import { NextResponse } from "next/server";
import { computePlatformHealth } from "@/lib/governance/platform-health-center";

export const dynamic = "force-dynamic";

export async function GET() {
  const t0 = Date.now();
  const report = computePlatformHealth(Math.max(1, Date.now() - t0));
  return NextResponse.json({ success: true, ...report });
}

