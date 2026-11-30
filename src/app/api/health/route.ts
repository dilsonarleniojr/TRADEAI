import { NextResponse } from "next/server";
import { collectSystemHealth } from "@/lib/health/health-check";

export const dynamic = "force-dynamic";

export async function GET() {
  const report = await collectSystemHealth(true);
  const httpStatus = report.status === "unhealthy" ? 503 : 200;
  return NextResponse.json(report, { status: httpStatus });
}
