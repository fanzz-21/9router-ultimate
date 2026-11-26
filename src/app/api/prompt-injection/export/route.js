import { NextResponse } from "next/server";
import { exportPromptInjections } from "@/lib/db/repos/promptInjectionRepo";
import { audit, requireAdmin } from "../_shared";

export const dynamic = "force-dynamic";

/** GET /api/prompt-injection/export - every injection and the library as one JSON file. */
export async function GET() {
  const { error } = await requireAdmin();
  if (error) return error;
  try {
    const data = await exportPromptInjections();
    await audit("prompt_injection_exported", "GET", "/api/prompt-injection/export", `Exported ${data.byKey.length} key, ${Object.keys(data.byModel).length} model, ${Object.keys(data.templates).length} library entries`);
    const stamp = data.exportedAt.slice(0, 10);
    return new NextResponse(JSON.stringify(data, null, 2), {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="prompt-injections-${stamp}.json"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (e) {
    console.error("[API] Failed to export prompt injections:", e);
    return NextResponse.json({ error: "Failed to export" }, { status: 500 });
  }
}
