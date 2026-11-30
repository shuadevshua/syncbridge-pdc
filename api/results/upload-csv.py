from http.server import BaseHTTPRequestHandler
from api._core import parse_csv_text, read_json_body, send_json


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        try:
            body = read_json_body(self)
            csv_content = str(body.get("csv_content", ""))
            filename = str(body.get("filename", "uploaded.csv"))
            raw_rows, summary_rows = parse_csv_text(csv_content)
            if not summary_rows:
                send_json(self, 400, {"detail": "Could not parse valid benchmark rows from CSV."})
                return
            send_json(
                self,
                200,
                {
                    "source": filename,
                    "has_data": True,
                    "raw_rows": raw_rows,
                    "summary_rows": summary_rows,
                },
            )
        except Exception as exc:
            send_json(self, 400, {"detail": str(exc)})
