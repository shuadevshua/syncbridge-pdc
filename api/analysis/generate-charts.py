from http.server import BaseHTTPRequestHandler
from api._core import run_analyze_subprocess, send_json


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            res = run_analyze_subprocess()
            send_json(self, 200, res)
        except FileNotFoundError as exc:
            send_json(self, 404, {"detail": str(exc)})
        except Exception as exc:
            send_json(self, 500, {"detail": str(exc)})
