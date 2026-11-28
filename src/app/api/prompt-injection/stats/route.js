import { NextResponse } from "next/server";
import { getPromptInjectionStats } from "@/lib/db/repos/promptInjectionStatsRepo";
import { requireAdmin } from "../_shared";

export const dynamic = "force-dynamic";

/** GET ?days=14 - how many requests each injection was applied to. Counts only, never prompt text. */
export async function GET(request) {
  const { error } = await requireAdmin();
  if (error) return error;
  try {
    const raw = parseInt(new URL(request.url).searchParams.get("days") || "14", 10);
    return NextResponse.json(await getPromptInjectionStats(Number.isFinite(raw) ? raw : 14));
  } catch (e) {
    console.error("[API] Failed to read prompt injection stats:", e);
    return NextResponse.json({ error: "Failed to read stats" }, { status: 500 });
  }
}
