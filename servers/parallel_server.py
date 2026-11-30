"""
parallel_server.py — Multi-process parallel TCP server for PDC benchmark.

Implements a master-worker design:
- Master process accepts connections and uses a thread-per-connection pattern for I/O.
- The master process NEVER executes compute tasks; all CPU-bound workloads are
  dispatched to a pre-warmed ProcessPoolExecutor.
- Each client thread reads length-prefixed JSON requests, submits the job to the pool,
  waits for the Future, and transmits the JSON response with timing info.
- Full graceful shutdown handling on SIGINT / Ctrl+C.
"""

from __future__ import annotations

import argparse
import logging
import os
import signal
import socket
import sys
import threading
import time
from concurrent.futures import Future, ProcessPoolExecutor
from typing import Any

# Ensure parent directory is on sys.path so 'common' package can be imported
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from common.protocol import recv_msg, send_msg
from common.workloads import execute_job

# Set up structured logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] [%(threadName)s] %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("ParallelServer")


def _worker_init(parent_dir: str) -> None:
    """Initializer for child processes in ProcessPoolExecutor.

    Guarantees that the parent directory is present in sys.path on Windows
    when child processes are spawned.
    """
    if parent_dir not in sys.path:
        sys.path.insert(0, parent_dir)


class ParallelServer:
    """TCP server using master-worker architecture with ProcessPoolExecutor.

    Parameters
    ----------
    host : str
        IP address or hostname to bind to. Default is '127.0.0.1'.
    port : int
        Port number to listen on. Default is 65432.
    workers : int | None
        Number of worker processes in the pool. Default is os.cpu_count() or 1.
    backlog : int
        Listen backlog size for incoming connections. Default is 128.
    """

    def __init__(
        self,
        host: str = "127.0.0.1",
        port: int = 65432,
        workers: int | None = None,
        backlog: int = 128,
    ) -> None:
        self.host = host
        self.port = port
        self.workers = workers if (workers is not None and workers > 0) else (os.cpu_count() or 1)
        self.backlog = max(backlog, 128)

        self._server_sock: socket.socket | None = None
        self._executor: ProcessPoolExecutor | None = None
        self._shutdown_event = threading.Event()
        self._active_sockets: set[socket.socket] = set()
        self._sockets_lock = threading.Lock()
        self._is_stopped = False

    def _warmup(self) -> None:
        """Warm up the worker process pool by submitting trivial tasks.

        Spawning processes and initializing Python runtimes takes time.
        Running trivial jobs upfront ensures that process startup latency
        does not skew benchmark timings.
        """
        if self._executor is None:
            raise RuntimeError("Executor has not been initialized.")

        logger.info("Warming up %d worker process(es)...", self.workers)
        t_start = time.perf_counter()
        futures: list[Future[Any]] = [
            self._executor.submit(execute_job, "prime_count", {"n": 10})
            for _ in range(self.workers)
        ]
        for f in futures:
            f.result()
        warmup_time = time.perf_counter() - t_start
        logger.info("Warm-up complete for %d worker(s) in %.4fs.", self.workers, warmup_time)

    def _handle_client(self, client_sock: socket.socket, client_addr: tuple[str, int]) -> None:
        """Handle communication with a connected client.

        Reads length-prefixed JSON requests from the socket, submits jobs to
        the process pool, waits for results, and writes JSON responses back.

        Parameters
        ----------
        client_sock : socket.socket
            Accepted client socket.
        client_addr : tuple[str, int]
            Client address (IP, port).
        """
        client_str = f"{client_addr[0]}:{client_addr[1]}"
        logger.info("Accepted connection from %s", client_str)

        with self._sockets_lock:
            if self._shutdown_event.is_set():
                client_sock.close()
                return
            self._active_sockets.add(client_sock)

        try:
            while not self._shutdown_event.is_set():
                try:
                    request = recv_msg(client_sock)
                except ConnectionError:
                    logger.debug("Client %s disconnected abruptly.", client_str)
                    break
                except Exception as err:
                    logger.warning("Error reading message from %s: %s", client_str, err)
                    break

                # None indicates normal connection closure by client
                if request is None:
                    logger.debug("Client %s closed connection cleanly.", client_str)
                    break

                logger.info("Request received from %s: %s", client_str, request)
                t_start = time.perf_counter()

                req_id: Any = None
                job_name: str | None = None
                params: dict[str, Any] = {}

                # Master NEVER computes: validate and dispatch to process pool
                try:
                    if not isinstance(request, dict):
                        raise ValueError(f"Request must be a JSON object, got {type(request).__name__}")

                    req_id = request.get("id")
                    job_name = request.get("job")
                    if not job_name or not isinstance(job_name, str):
                        raise ValueError(f"Missing or invalid 'job' field: {job_name!r}")

                    raw_params = request.get("params")
                    if raw_params is not None:
                        if not isinstance(raw_params, dict):
                            raise ValueError(f"'params' must be a dictionary, got {type(raw_params).__name__}")
                        params = raw_params

                    if self._executor is None or self._shutdown_event.is_set():
                        raise RuntimeError("Server is shutting down; cannot process request.")

                    # Submit CPU-bound task to process pool
                    future = self._executor.submit(execute_job, job_name, params)
                    result = future.result()
                    server_time = round(time.perf_counter() - t_start, 4)

                    response: dict[str, Any] = {
                        "id": req_id,
                        "result": result,
                        "server_time": server_time,
                    }
                    logger.info(
                        "Request completed: id=%s job=%s server_time=%.4fs client=%s",
                        req_id, job_name, server_time, client_str,
                    )

                except Exception as err:
                    server_time = round(time.perf_counter() - t_start, 4)
                    logger.error(
                        "Error processing request id=%s (job=%s) from %s: %s",
                        req_id, job_name, client_str, err,
                    )
                    response = {
                        "id": req_id,
                        "error": str(err),
                        "result": None,
                        "server_time": server_time,
                    }

                # Send response back to the client
                try:
                    send_msg(client_sock, response)
                except ConnectionError:
                    logger.warning("Failed to send response to %s (client disconnected).", client_str)
                    break
                except Exception as err:
                    logger.error("Failed to send response to %s: %s", client_str, err)
                    break

        finally:
            with self._sockets_lock:
                self._active_sockets.discard(client_sock)
            try:
                client_sock.close()
            except OSError:
                pass
            logger.info("Connection closed for %s", client_str)

    def start(self) -> None:
        """Start the parallel TCP server.

        Initializes the ProcessPoolExecutor, completes the warm-up phase,
        binds to the listening socket, and begins accepting connections.
        """
        parent_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))

        # Initialize ProcessPoolExecutor ONCE at startup
        self._executor = ProcessPoolExecutor(
            max_workers=self.workers,
            initializer=_worker_init,
            initargs=(parent_dir,),
        )

        # Pre-warm worker processes so process startup does not skew benchmarks
        self._warmup()

        # Set up listening socket
        sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        sock.bind((self.host, self.port))
        sock.listen(self.backlog)
        # Timeout on accept allows the main loop to periodically check shutdown_event
        # and respond promptly to signals/KeyboardInterrupt on Windows
        sock.settimeout(1.0)
        self._server_sock = sock

        logger.info(
            "Parallel Server listening on %s:%d (workers=%d, backlog=%d)",
            self.host, self.port, self.workers, self.backlog,
        )

        try:
            while not self._shutdown_event.is_set():
                try:
                    client_sock, client_addr = sock.accept()
                except socket.timeout:
                    continue
                except OSError:
                    # Socket was closed during shutdown
                    break

                # Lightweight I/O thread per accepted connection
                thread = threading.Thread(
                    target=self._handle_client,
                    args=(client_sock, client_addr),
                    name=f"ClientThread-{client_addr[0]}:{client_addr[1]}",
                    daemon=True,
                )
                thread.start()

        except KeyboardInterrupt:
            logger.info("KeyboardInterrupt received in main server loop.")
        finally:
            self.stop()

    def stop(self) -> None:
        """Gracefully stop the server, closing sockets and shutting down the executor."""
        if self._is_stopped:
            return
        self._is_stopped = True

        logger.info("Initiating graceful server shutdown...")
        self._shutdown_event.set()

        # Close listening socket
        if self._server_sock is not None:
            try:
                self._server_sock.close()
            except OSError:
                pass
            self._server_sock = None

        # Close active client connections
        with self._sockets_lock:
            for s in list(self._active_sockets):
                try:
                    s.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
                try:
                    s.close()
                except OSError:
                    pass
            self._active_sockets.clear()

        # Shut down ProcessPoolExecutor
        if self._executor is not None:
            logger.info("Shutting down worker process pool...")
            self._executor.shutdown(wait=True, cancel_futures=True)
            self._executor = None

        logger.info("Parallel Server stopped successfully.")


def parse_args() -> argparse.Namespace:
    """Parse and validate command line arguments."""
    parser = argparse.ArgumentParser(
        description="Parallel TCP Server using master-worker design (ProcessPoolExecutor)."
    )
    parser.add_argument(
        "--host",
        type=str,
        default="127.0.0.1",
        help="Host/IP address to bind to (default: 127.0.0.1)",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=65432,
        help="Port number to listen on (default: 65432)",
    )
    parser.add_argument(
        "--workers",
        type=int,
        default=os.cpu_count() or 1,
        help=f"Number of worker processes in the pool (default: {os.cpu_count() or 1})",
    )
    return parser.parse_args()


def main() -> None:
    """Main entry point for running the parallel server from CLI."""
    args = parse_args()
    if args.workers < 1:
        logger.error("--workers must be greater than or equal to 1 (got %d)", args.workers)
        sys.exit(1)

    server = ParallelServer(host=args.host, port=args.port, workers=args.workers)

    def _sigterm_handler(signum: int, frame: Any) -> None:
        logger.info("Caught termination signal (%d); shutting down...", signum)
        server.stop()
        sys.exit(0)

    if hasattr(signal, "SIGTERM"):
        try:
            signal.signal(signal.SIGTERM, _sigterm_handler)
        except (ValueError, AttributeError):
            pass

    try:
        server.start()
    except KeyboardInterrupt:
        logger.info("KeyboardInterrupt caught in main; shutting down...")
        server.stop()


if __name__ == "__main__":
    main()
