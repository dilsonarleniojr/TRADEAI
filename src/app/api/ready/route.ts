import { NextResponse } from "next/server";
import { collectSystemHealth } from "@/lib/health/health-check";

export const dynamic = "force-dynamic";

export async function GET() {
  const report = await collectSystemHealth(false);
  const ready = report.dependencies.database.status === "up";
  return NextResponse.json(
    {
      ready,
      status: report.status,
      version: report.version,
      uptime: report.uptime,
      timestamp: report.timestamp,
      dependencies: report.dependencies,
    },
    { status: ready ? 200 : 503 }
  );
}
