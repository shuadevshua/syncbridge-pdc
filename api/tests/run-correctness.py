from http.server import BaseHTTPRequestHandler
from api._core import run_correctness_subprocess, send_json


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            report = run_correctness_subprocess()
            send_json(self, 200, report)
        except Exception as exc:
            send_json(self, 500, {"detail": str(exc)})
