import { NextRequest, NextResponse } from "next/server";
import { spawn, type ChildProcess } from "child_process";
import fs from "fs";
import path from "path";

export const dynamic = "force-dynamic";

type JobStatus = "running" | "completed" | "failed";

interface ProfitabilityJob {
  jobId: string;
  status: JobStatus;
  startedAt: number;
  finishedAt?: number;
  params: { symbol: string; days: number; timeframe: string; maxCalls: number; mode: string };
  logs: string[];
  reportFile?: string;
  error?: string;
}

const SYMBOL_RE = /^[A-Z0-9]{4,15}USDT$/;
const TIMEFRAMES = new Set(["15m", "1h", "4h"]);
const MODES = new Set(["replay", "audit"]);

let currentJob: ProfitabilityJob | null = null;
let currentProc: ChildProcess | null = null;
let currentTimer: ReturnType<typeof setTimeout> | null = null;

function appendLog(job: ProfitabilityJob, chunk: Buffer) {
  const lines = chunk.toString("utf-8").split(/\r?\n/).filter(Boolean);
  for (const line of lines) {
    job.logs.push(line);
    if (job.logs.length > 30) job.logs.shift();
    const match = line.match(/profitability_[a-zA-Z0-9_-]+\.json/);
    if (match) job.reportFile = match[0];
  }
}

export async function POST(request: NextRequest) {
  if (currentJob && currentJob.status === "running") {
    return NextResponse.json(
      { error: "Já existe uma avaliação em andamento.", jobId: currentJob.jobId },
      { status: 409 }
    );
  }

  let body: any = {};
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Payload JSON inválido." }, { status: 400 });
  }

  const symbol = String(body.symbol || "BTCUSDT").trim().toUpperCase();
  const days = Number(body.days ?? 7);
  const timeframe = String(body.timeframe || "15m");
  const maxCalls = Number(body.maxCalls ?? 30);
  const mode = String(body.mode || "replay");

  if (!SYMBOL_RE.test(symbol)) {
    return NextResponse.json({ error: "Símbolo inválido (ex: BTCUSDT)." }, { status: 400 });
  }
  if (!Number.isInteger(days) || days < 1 || days > 60) {
    return NextResponse.json({ error: "Período (days) deve ser inteiro entre 1 e 60." }, { status: 400 });
  }
  if (!TIMEFRAMES.has(timeframe)) {
    return NextResponse.json({ error: "Timeframe inválido (15m, 1h, 4h)." }, { status: 400 });
  }
  if (!Number.isInteger(maxCalls) || maxCalls < 5 || maxCalls > 100) {
    return NextResponse.json({ error: "maxCalls deve ser inteiro entre 5 e 100." }, { status: 400 });
  }
  if (!MODES.has(mode)) {
    return NextResponse.json({ error: "Modo inválido (replay ou audit)." }, { status: 400 });
  }

  const venvPy = path.join(process.cwd(), ".venv", "bin", "python");
  const pythonBin = fs.existsSync(venvPy) ? venvPy : "python3";
  const scriptPath = path.join(process.cwd(), "scripts", "evaluate_ai_profitability.py");

  const jobId = `prof_${Date.now()}`;
  const job: ProfitabilityJob = {
    jobId,
    status: "running",
    startedAt: Date.now(),
    params: { symbol, days, timeframe, maxCalls, mode },
    logs: [],
  };
  currentJob = job;

  const args = [
    scriptPath,
    "--mode", mode,
    "--symbol", symbol,
    "--interval", timeframe,
    "--max-calls", String(maxCalls),
    "--max-hours", String(days * 24),
  ];

  const proc = spawn(pythonBin, args, { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] });
  currentProc = proc;

  proc.stdout?.on("data", (d: Buffer) => appendLog(job, d));
  proc.stderr?.on("data", (d: Buffer) => appendLog(job, d));

  currentTimer = setTimeout(() => {
    if (currentProc && job.status === "running") {
      currentProc.kill("SIGTERM");
      job.status = "failed";
      job.error = "Timeout de segurança (10 minutos) excedido.";
      job.finishedAt = Date.now();
    }
  }, 10 * 60 * 1000);

  proc.on("close", (code) => {
    if (currentTimer) {
      clearTimeout(currentTimer);
      currentTimer = null;
    }
    currentProc = null;
    if (job.status === "running") {
      job.finishedAt = Date.now();
      if (code === 0) {
        job.status = "completed";
      } else {
        job.status = "failed";
        job.error = job.logs[job.logs.length - 1] || `Processo encerrado com código ${code}.`;
      }
    }
  });

  return NextResponse.json({ jobId, status: job.status }, { status: 202 });
}

export async function GET(request: NextRequest) {
  const jobId = request.nextUrl.searchParams.get("jobId");
  if (!currentJob || (jobId && currentJob.jobId !== jobId)) {
    return NextResponse.json({ status: "idle" });
  }
  return NextResponse.json({
    ...currentJob,
    elapsedMs: (currentJob.finishedAt || Date.now()) - currentJob.startedAt,
  });
}

export async function DELETE(request: NextRequest) {
  const jobId = request.nextUrl.searchParams.get("jobId");
  if (!currentJob || currentJob.status !== "running" || (jobId && currentJob.jobId !== jobId)) {
    return NextResponse.json({ error: "Nenhum job ativo correspondente." }, { status: 404 });
  }
  if (currentProc) {
    currentProc.kill("SIGTERM");
  }
  currentJob.status = "failed";
  currentJob.error = "Cancelado pelo usuário.";
  currentJob.finishedAt = Date.now();
  return NextResponse.json({ cancelled: true, jobId: currentJob.jobId });
}
