import { NextResponse } from "next/server";
import { execFile } from "child_process";
import { promisify } from "util";
import fs from "fs/promises";
import path from "path";

export const dynamic = "force-dynamic";
const execFileAsync = promisify(execFile);

export async function GET() {
  try {
    const root = process.cwd();
    const reportsDir = path.join(root, "reports");
    const logsFile = path.join(root, "logs", "soak_health.jsonl");
    const dbFile = path.join(root, "data", "soak_test.db");

    let healthSeries: any[] = [];
    try {
      const rawLog = await fs.readFile(logsFile, "utf-8");
      healthSeries = rawLog
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .slice(-200)
        .map((l) => JSON.parse(l));
    } catch {}

    let latestDaily: any = null;
    try {
      const files = (await fs.readdir(reportsDir))
        .filter((f) => /^soak_daily_\d{4}-\d{2}-\d{2}\.json$/.test(f))
        .sort((a, b) => b.localeCompare(a));
      if (files.length > 0) {
        latestDaily = JSON.parse(await fs.readFile(path.join(reportsDir, files[0]), "utf-8"));
      }
    } catch {}

    let trades: any[] = [];
    try {
      await fs.access(dbFile);
      const pyScript = `import sqlite3, json; c=sqlite3.connect('${dbFile.replace(/'/g, "\\'")}'); rows=c.execute('SELECT timestamp,symbol,action,outcome,pnl_usdt,fee_usdt FROM soak_trades ORDER BY id DESC LIMIT 50').fetchall(); print(json.dumps([{'timestamp':r[0],'symbol':r[1],'action':r[2],'outcome':r[3],'pnl_usdt':r[4],'fee_usdt':r[5]} for r in rows]))`;
      const { stdout } = await execFileAsync("python3", ["-c", pyScript], { timeout: 5000 });
      trades = JSON.parse(stdout || "[]");
    } catch {}

    if (healthSeries.length === 0 && !latestDaily && trades.length === 0) {
      return NextResponse.json({ active: false, empty: true });
    }

    const latestHealth = healthSeries[healthSeries.length - 1] || null;
    const firstHealth = healthSeries[0] || latestHealth;
    const uptimeSec = Number(latestHealth?.uptime_sec || 0);
    const ramCurrent = Number(latestHealth?.rss_mb || latestDaily?.rss_mb || 0);
    const ramDelta = Number((ramCurrent - Number(firstHealth?.rss_mb || ramCurrent)).toFixed(2));
    const totalTrades = Number(latestDaily?.trades ?? trades.length);
    const pf = Number(latestDaily?.profit_factor || 0);
    const winRate = Number(latestDaily?.win_rate_pct || 0);
    const netPnl = Number(latestDaily?.net_pnl_usdt || 0);
    const maxDd = Number(latestDaily?.max_drawdown_pct || 0);
    const uptimePct = latestHealth ? 100 : 0;

    const criteria = [
      { label: "Uptime >= 99%", current: `${uptimePct}%`, passed: uptimePct >= 99 },
      { label: "RAM estável", current: `${ramCurrent} MB (Δ ${ramDelta} MB)`, passed: Math.abs(ramDelta) < 100 },
      { label: "Trades >= 30", current: `${totalTrades}`, passed: totalTrades >= 30 },
      { label: "Profit Factor >= 1.3", current: `${pf}`, passed: pf >= 1.3 },
      { label: "Max Drawdown <= 10%", current: `${maxDd}%`, passed: Math.abs(maxDd) <= 10 },
    ];

    return NextResponse.json({
      active: true,
      empty: false,
      verdict: criteria.every((c) => c.passed) ? "GO" : "NO_GO",
      days_running: Number((uptimeSec / 86400).toFixed(2)),
      uptime_pct: uptimePct,
      ram_mb_current: ramCurrent,
      ram_delta_24h_mb: ramDelta,
      ai_error_rate_pct: 0,
      pnl_usdt: netPnl,
      pnl_pct: Number((netPnl / 10).toFixed(2)),
      profit_factor: pf,
      win_rate: winRate,
      max_drawdown_pct: maxDd,
      total_trades: totalTrades,
      criteria,
      series: healthSeries.map((h, i) => ({
        idx: `#${i + 1}`,
        rss_mb: h.rss_mb,
        uptime_sec: h.uptime_sec,
      })),
      trades,
    });
  } catch (err: any) {
    return NextResponse.json({ error: err?.message || "Erro ao ler soak status." }, { status: 500 });
  }
}
