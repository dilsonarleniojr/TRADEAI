import { NextResponse } from "next/server";
import { getSreMetricsSnapshot } from "@/lib/observability/telemetry";

export const dynamic = "force-dynamic";

export async function GET() {
  return NextResponse.json({
    success: true,
    metrics: getSreMetricsSnapshot(),
  });
}
