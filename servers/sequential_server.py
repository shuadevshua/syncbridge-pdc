"""
sequential_server.py — Single-threaded, single-process TCP server.

Processes benchmark requests sequentially: one connection and one job at a time.
Provides a baseline for evaluating concurrency models (e.g. process-pool servers).
"""

from __future__ import annotations

import argparse
import logging
import os
import socket
import sys
import time
from typing import Any

# Ensure common package is on sys.path
sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from common.protocol import recv_msg, send_msg
from common.workloads import execute_job

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(message)s",
    datefmt="%Y-%m-%d %H:%M:%S",
)
logger = logging.getLogger("SequentialServer")


def handle_connection(client_sock: socket.socket, client_addr: tuple[str, int]) -> None:
    """Handle incoming requests from a connected client sequentially.

    Reads requests until the client closes the connection or an error occurs.
    For each request:
      1. Receives and validates the JSON request.
      2. Executes the requested workload.
      3. Measures server-side compute/processing time.
      4. Sends back the framed JSON response.

    Parameters
    ----------
    client_sock : socket.socket
        Accepted client socket connection.
    client_addr : tuple[str, int]
        Remote (IP, port) address tuple of the client.
    """
    logger.info("Accepted connection from %s:%d", client_addr[0], client_addr[1])
    try:
        while True:
            # Receive request using protocol helper
            try:
                request = recv_msg(client_sock)
            except (ConnectionError, ConnectionResetError) as e:
                logger.info(
                    "Client %s:%d disconnected abruptly: %s",
                    client_addr[0],
                    client_addr[1],
                    e,
                )
                break
            except Exception as e:
                logger.warning(
                    "Error receiving from %s:%d: %s",
                    client_addr[0],
                    client_addr[1],
                    e,
                )
                break

            # None indicates clean disconnect by client
            if request is None:
                logger.info("Client %s:%d closed connection", client_addr[0], client_addr[1])
                break

            # Validate request is a dictionary
            if not isinstance(request, dict):
                logger.warning(
                    "Invalid payload from %s:%d: expected JSON object, got %r",
                    client_addr[0],
                    client_addr[1],
                    type(request).__name__,
                )
                try:
                    send_msg(
                        client_sock,
                        {
                            "id": None,
                            "error": "Invalid request: expected a JSON object",
                            "server_time": 0.0,
                        },
                    )
                except Exception:
                    pass
                continue

            req_id: Any = request.get("id")
            job_name: Any = request.get("job")
            params: Any = request.get("params")

            # Validate 'job' field
            if not isinstance(job_name, str) or not job_name:
                logger.warning(
                    "Malformed request [id=%s] from %s:%d: missing or invalid 'job' field: %r",
                    req_id,
                    client_addr[0],
                    client_addr[1],
                    job_name,
                )
                try:
                    send_msg(
                        client_sock,
                        {
                            "id": req_id,
                            "error": "Missing or invalid 'job' field: must be a non-empty string",
                            "server_time": 0.0,
                        },
                    )
                except Exception:
                    pass
                continue

            # Validate 'params' field (must be dict if supplied)
            if params is not None and not isinstance(params, dict):
                logger.warning(
                    "Malformed request [id=%s] from %s:%d: 'params' must be a dictionary: %r",
                    req_id,
                    client_addr[0],
                    client_addr[1],
                    type(params).__name__,
                )
                try:
                    send_msg(
                        client_sock,
                        {
                            "id": req_id,
                            "error": "'params' field must be a dictionary/object if provided",
                            "server_time": 0.0,
                        },
                    )
                except Exception:
                    pass
                continue

            # Execute workload and measure server-side execution time
            start_time = time.perf_counter()
            try:
                result = execute_job(job_name, params)
                elapsed = time.perf_counter() - start_time
                server_time = round(elapsed, 4)

                logger.info(
                    "Request processed: id=%s, job=%s, params=%s, server_time=%.4fs",
                    req_id,
                    job_name,
                    params,
                    server_time,
                )

                response: dict[str, Any] = {
                    "id": req_id,
                    "result": result,
                    "server_time": server_time,
                }
            except Exception as e:
                elapsed = time.perf_counter() - start_time
                server_time = round(elapsed, 4)

                logger.error(
                    "Job execution failed: id=%s, job=%s, params=%s, error=%s, server_time=%.4fs",
                    req_id,
                    job_name,
                    params,
                    e,
                    server_time,
                )

                response = {
                    "id": req_id,
                    "error": str(e),
                    "server_time": server_time,
                }

            # Send back the response
            try:
                send_msg(client_sock, response)
            except (ConnectionError, ConnectionResetError, BrokenPipeError) as e:
                logger.warning(
                    "Failed to send response to %s:%d: %s",
                    client_addr[0],
                    client_addr[1],
                    e,
                )
                break
            except Exception as e:
                logger.error(
                    "Unexpected error sending response to %s:%d: %s",
                    client_addr[0],
                    client_addr[1],
                    e,
                )
                break
    finally:
        try:
            client_sock.close()
        except Exception:
            pass


def run_server(host: str = "127.0.0.1", port: int = 65432, backlog: int = 128) -> None:
    """Start and run the sequential TCP server.

    Binds to (host, port), listens with specified backlog, and accepts
    incoming connections sequentially in a loop. Handles Ctrl+C for graceful
    shutdown.

    Parameters
    ----------
    host : str
        Host IP address or hostname to bind.
    port : int
        Port number to listen on.
    backlog : int
        Socket backlog size for pending connections (>= 128).
    """
    if backlog < 128:
        backlog = 128

    server_sock = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    server_sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)

    try:
        server_sock.bind((host, port))
        server_sock.listen(backlog)
        # Timeout on accept allows checking for shutdown / KeyboardInterrupt periodically on Windows
        server_sock.settimeout(1.0)
        logger.info("Sequential server listening on %s:%d (backlog=%d)", host, port, backlog)
        logger.info("Ready to accept connections (Press Ctrl+C to stop)...")

        while True:
            try:
                client_sock, client_addr = server_sock.accept()
            except socket.timeout:
                continue
            except KeyboardInterrupt:
                logger.info("Interrupt received while waiting for connection. Shutting down...")
                break

            # Sequential server handles one connection at a time in the main thread
            try:
                handle_connection(client_sock, client_addr)
            except KeyboardInterrupt:
                logger.info("Interrupt received during connection processing. Shutting down...")
                break

    except KeyboardInterrupt:
        logger.info("Sequential server shutting down gracefully...")
    except Exception as e:
        logger.error("Server fatal error: %s", e, exc_info=True)
    finally:
        server_sock.close()
        logger.info("Server socket closed.")


def parse_args() -> argparse.Namespace:
    """Parse command line arguments for the sequential server.

    Returns
    -------
    argparse.Namespace
        Parsed CLI arguments containing host, port, and backlog.
    """
    parser = argparse.ArgumentParser(
        description="Sequential TCP Server for PDC Benchmark Workloads",
        formatter_class=argparse.ArgumentDefaultsHelpFormatter,
    )
    parser.add_argument(
        "--host",
        type=str,
        default="127.0.0.1",
        help="Host IP address to bind",
    )
    parser.add_argument(
        "--port",
        type=int,
        default=65432,
        help="Port number to listen on",
    )
    parser.add_argument(
        "--backlog",
        type=int,
        default=128,
        help="Socket listen backlog size (>= 128)",
    )
    return parser.parse_args()


if __name__ == "__main__":
    args = parse_args()
    try:
        run_server(host=args.host, port=args.port, backlog=args.backlog)
    except KeyboardInterrupt:
        logger.info("Sequential server terminated by user.")
