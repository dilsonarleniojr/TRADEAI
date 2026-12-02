import { NextResponse } from "next/server";
import { spawn } from "child_process";
import fs from "fs/promises";
import path from "path";

export const dynamic = "force-dynamic";

let isRunning = false;

function runCmd(bin: string, args: string[]): Promise<{ ok: boolean; code: number; output: string; durationMs: number }> {
  const start = Date.now();
  return new Promise((resolve) => {
    const proc = spawn(bin, args, { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    proc.stdout?.on("data", (d) => { out += d.toString(); });
    proc.stderr?.on("data", (d) => { out += d.toString(); });
    proc.on("close", (code) => {
      resolve({ ok: code === 0, code: code ?? 1, output: out.slice(-1500), durationMs: Date.now() - start });
    });
  });
}

export async function GET() {
  try {
    const p = path.join(process.cwd(), "reports", "test_results_latest.json");
    const raw = await fs.readFile(p, "utf-8");
    return NextResponse.json({ empty: false, ...JSON.parse(raw) });
  } catch {
    return NextResponse.json({ empty: true, suites: [] });
  }
}

export async function POST() {
  if (isRunning) {
    return NextResponse.json({ error: "Suite de testes já está em execução." }, { status: 409 });
  }
  isRunning = true;
  const started = Date.now();
  try {
    const pyRes = await runCmd("python3", ["-m", "unittest", "tests/test_profitability_evaluator.py", "-v"]);
    const tscRes = await runCmd("./node_modules/.bin/tsc", ["--noEmit"]);

    const suites = [
      { name: "Profitability Evaluator (Python)", passed: pyRes.ok ? 2 : 0, failed: pyRes.ok ? 0 : 1, duration_ms: pyRes.durationMs },
      { name: "TypeScript (tsc --noEmit)", passed: tscRes.ok ? 1 : 0, failed: tscRes.ok ? 0 : 1, duration_ms: tscRes.durationMs },
    ];

    const payload = {
      timestamp: new Date().toISOString(),
      duration_ms: Date.now() - started,
      passed: suites.reduce((a, b) => a + b.passed, 0),
      failed: suites.reduce((a, b) => a + b.failed, 0),
      suites,
      stderr_tail: (!pyRes.ok ? pyRes.output : !tscRes.ok ? tscRes.output : "").slice(-500),
    };

    const outDir = path.join(process.cwd(), "reports");
    await fs.mkdir(outDir, { recursive: true });
    await fs.writeFile(path.join(outDir, "test_results_latest.json"), JSON.stringify(payload, null, 2));
    return NextResponse.json({ empty: false, ...payload });
  } finally {
    isRunning = false;
  }
}
