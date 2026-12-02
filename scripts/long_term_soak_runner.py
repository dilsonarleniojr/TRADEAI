#!/usr/bin/env python3
"""Runner Contínuo 24/7 de Forward-Testing & Soak Test (Paper Trading exclusivo)."""

from __future__ import annotations

import argparse
import json
import os
import resource
import signal
import sqlite3
import sys
import time
from pathlib import Path

from scripts.evaluate_ai_profitability import fetch_binance_klines, generate_replay_signal, simulate_trade

RUNNING = True


def _handle_signal(_signum, _frame):
    global RUNNING
    RUNNING = False


signal.signal(signal.SIGINT, _handle_signal)
signal.signal(signal.SIGTERM, _handle_signal)


def init_db(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path))
    conn.execute(
        """CREATE TABLE IF NOT EXISTS soak_trades (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            timestamp INTEGER NOT NULL,
            symbol TEXT NOT NULL,
            action TEXT NOT NULL,
            outcome TEXT NOT NULL,
            pnl_usdt REAL NOT NULL,
            fee_usdt REAL NOT NULL
        )"""
    )
    conn.commit()
    return conn


def get_rss_mb() -> float:
    return round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024.0, 2)


def write_health_sample(log_path: Path, started_at: float, errors: int) -> None:
    log_path.parent.mkdir(parents=True, exist_ok=True)
    entry = {
        "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "uptime_sec": round(time.time() - started_at, 1),
        "rss_mb": get_rss_mb(),
        "agent_errors": errors,
    }
    with log_path.open("a", encoding="utf-8") as f:
        f.write(json.dumps(entry) + "\n")


def generate_daily_report(db_path: Path, log_path: Path) -> Path:
    conn = init_db(db_path)
    rows = conn.execute("SELECT outcome, pnl_usdt FROM soak_trades").fetchall()
    conn.close()
    wins = [r[1] for r in rows if r[1] > 0]
    losses = [abs(r[1]) for r in rows if r[1] <= 0]
    gross_win = sum(wins)
    gross_loss = sum(losses)
    pf = round(gross_win / gross_loss, 2) if gross_loss > 0 else (99.0 if gross_win > 0 else 0.0)
    win_rate = round((len(wins) / len(rows)) * 100.0, 2) if rows else 0.0
    net_pnl = round(sum(r[1] for r in rows), 2)
    rss_mb = get_rss_mb()
    verdict = "GO" if len(rows) >= 30 and pf >= 1.3 else "NO_GO"
    out = Path("reports") / f"soak_daily_{time.strftime('%Y-%m-%d')}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(
        json.dumps(
            {
                "date": time.strftime("%Y-%m-%d"),
                "trades": len(rows),
                "win_rate_pct": win_rate,
                "profit_factor": pf,
                "net_pnl_usdt": net_pnl,
                "rss_mb": rss_mb,
                "verdict": verdict,
            },
            indent=2,
        )
    )
    return out


def main() -> None:
    if os.environ.get("LIVE_TRADING", "").lower() == "true":
        print("CRITICAL: LIVE_TRADING=true detectado. Abortando imediatamente.", file=sys.stderr)
        sys.exit(2)
    os.environ["PAPER_TRADING"] = "true"

    parser = argparse.ArgumentParser()
    parser.add_argument("--interval-sec", type=int, default=900)
    parser.add_argument("--report-once", action="store_true")
    args = parser.parse_args()

    db_path = Path("data/soak_test.db")
    log_path = Path("logs/soak_health.jsonl")

    if args.report_once:
        out = generate_daily_report(db_path, log_path)
        print(f"Daily report written: {out}")
        return

    conn = init_db(db_path)
    started_at = time.time()
    errors = 0
    symbols = ["BTCUSDT", "ETHUSDT", "SOLUSDT"]

    while RUNNING:
        for sym in symbols:
            if not RUNNING:
                break
            try:
                klines = fetch_binance_klines(sym, "15m", limit=30)
                sig = generate_replay_signal(sym, klines[:-1])
                if sig.action in ("BUY", "SELL"):
                    res = simulate_trade(sig, klines[-1:], fee=0.001, slippage=0.0005)
                    if res:
                        conn.execute(
                            "INSERT INTO soak_trades (timestamp, symbol, action, outcome, pnl_usdt, fee_usdt) VALUES (?, ?, ?, ?, ?, ?)",
                            (res.timestamp, res.symbol, res.action, res.outcome, res.pnl_usdt, res.fee_usdt),
                        )
                        conn.commit()
            except Exception:
                errors += 1
        write_health_sample(log_path, started_at, errors)
        for _ in range(args.interval_sec):
            if not RUNNING:
                break
            time.sleep(1)

    conn.close()


if __name__ == "__main__":
    main()
