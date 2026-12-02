"""Smoke test that initializes the soak DB, writes a health sample, and generates a daily report."""

import json
import sqlite3
import time
import unittest
from pathlib import Path

from scripts.long_term_soak_runner import (
    generate_daily_report,
    init_db,
    write_health_sample,
)

DB_PATH = Path("data/soak_test.db")
HEALTH_LOG_PATH = Path("logs/soak_health.jsonl")


class PaperOperationsSmokeTest(unittest.TestCase):
    def test_paper_cycle_persists_visible_frontend_artifacts(self) -> None:
        conn = init_db(DB_PATH)
        conn.close()

        write_health_sample(HEALTH_LOG_PATH, started_at=time.time(), errors=0)
        report_path = generate_daily_report(DB_PATH, HEALTH_LOG_PATH)

        self.assertTrue(DB_PATH.exists(), f"Missing {DB_PATH}")
        self.assertTrue(HEALTH_LOG_PATH.exists(), f"Missing {HEALTH_LOG_PATH}")
        self.assertTrue(report_path.exists(), f"Missing {report_path}")

        lines = [line for line in HEALTH_LOG_PATH.read_text(encoding="utf-8").splitlines() if line.strip()]
        self.assertGreaterEqual(len(lines), 1)
        last_health = json.loads(lines[-1])
        self.assertIn("rss_mb", last_health)

        report_data = json.loads(report_path.read_text(encoding="utf-8"))
        self.assertIn("date", report_data)
        self.assertIn("verdict", report_data)

        with sqlite3.connect(DB_PATH) as check_conn:
            row = check_conn.execute("SELECT COUNT(*) FROM sqlite_master WHERE type='table'").fetchone()
            self.assertIsNotNone(row)
            self.assertGreaterEqual(row[0], 1)


if __name__ == "__main__":
    unittest.main()
