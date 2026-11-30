from http.server import BaseHTTPRequestHandler
from api._core import RAW_CSV_PATH, SUMMARY_CSV_PATH, get_hardware_info, send_json


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        send_json(
            self,
            200,
            {
                "status": "ok",
                "running": False,
                "hardware": get_hardware_info(),
                "has_raw_csv": RAW_CSV_PATH.exists() and RAW_CSV_PATH.stat().st_size > 0,
                "has_summary_csv": SUMMARY_CSV_PATH.exists() and SUMMARY_CSV_PATH.stat().st_size > 0,
            },
        )
