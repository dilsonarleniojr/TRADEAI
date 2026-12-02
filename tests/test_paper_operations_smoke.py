"""Smoke test that executes a real paper-trading cycle and persists data visible in the frontend."""

import json
import sqlite3
import unittest
from pathlib import Path

from scripts.long_term_soak_runner import (
    init_db,
    run_cycle,
    write_daily_report,
)

DB_PATH = Path("data/soak_test.db")
HEALTH_LOG_PATH = Path("logs/soak_health.jsonl")
REPORTS_DIR = Path("reports")


class PaperOperationsSmokeTest(unittest.TestCase):
    def test_paper_cycle_persists_visible_frontend_artifacts(self) -> None:
        conn = init_db(DB_PATH)
        try:
            run_cycle(conn, ["BTCUSDT", "ETHUSDT", "SOLUSDT"])
            report_path = write_daily_report(conn)
        finally:
            conn.close()

        self.assertTrue(DB_PATH.exists(), f"Missing {DB_PATH}")
        self.assertTrue(HEALTH_LOG_PATH.exists(), f"Missing {HEALTH_LOG_PATH}")
        self.assertTrue(report_path.exists(), f"Missing {report_path}")

        lines = [line for line in HEALTH_LOG_PATH.read_text(encoding="utf-8").splitlines() if line.strip()]
        self.assertGreaterEqual(len(lines), 1)
        last_health = json.loads(lines[-1])
        self.assertIn("ram_mb", last_health)
        self.assertIn("latency_ms", last_health)

        report_data = json.loads(report_path.read_text(encoding="utf-8"))
        self.assertIn("infra", report_data)
        self.assertIn("finance", report_data)

        with sqlite3.connect(DB_PATH) as check_conn:
            row = check_conn.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table'").fetchone()
            self.assertIsNotNone(row)
            self.assertGreaterEqual(row[0], 1)


if __name__ == "__main__":
    unittest.main()
