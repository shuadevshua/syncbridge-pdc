import json
from http.server import BaseHTTPRequestHandler
from api._core import read_json_body, run_streaming_benchmark, send_json


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            payload = read_json_body(self)
        except Exception as exc:
            send_json(self, 400, {"detail": f"Invalid JSON request body: {exc}"})
            return

        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson; charset=utf-8")
        self.send_header("Cache-Control", "no-cache, no-transform")
        self.send_header("X-Accel-Buffering", "no")
        self.end_headers()

        def emit(event: dict) -> None:
            line = (json.dumps(event) + "\n").encode("utf-8")
            self.wfile.write(line)
            self.wfile.flush()

        try:
            run_streaming_benchmark(payload, emit)
        except BrokenPipeError:
            pass
        except Exception as exc:
            try:
                emit({"type": "benchmark_error", "error": str(exc)})
            except Exception:
                pass
