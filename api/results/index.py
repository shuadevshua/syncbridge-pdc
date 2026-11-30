from http.server import BaseHTTPRequestHandler
from api._core import RAW_CSV_PATH, SUMMARY_CSV_PATH, parse_csv_text, send_json


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        raw_rows = []
        summary_rows = []
        source = "none"

        if RAW_CSV_PATH.exists() and RAW_CSV_PATH.stat().st_size > 0:
            raw_rows, summary_rows = parse_csv_text(RAW_CSV_PATH.read_text(encoding="utf-8"))
            source = "benchmarks/results/benchmark_results.csv"
        elif SUMMARY_CSV_PATH.exists() and SUMMARY_CSV_PATH.stat().st_size > 0:
            _, summary_rows = parse_csv_text(SUMMARY_CSV_PATH.read_text(encoding="utf-8"))
            source = "analysis/results_table.csv"

        send_json(
            self,
            200,
            {
                "source": source,
                "has_data": len(summary_rows) > 0,
                "raw_rows": raw_rows,
                "summary_rows": summary_rows,
            },
        )
