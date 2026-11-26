import { NextResponse } from "next/server";
import { importPromptInjections } from "@/lib/db/repos/promptInjectionRepo";
import { MAX_IMPORT_BYTES } from "@/lib/promptInjection/transfer";
import { audit, requireAdmin } from "../_shared";

export const dynamic = "force-dynamic";

/**
 * POST /api/prompt-injection/import
 * body: { data: <the export file>, onConflict?: "skip" | "overwrite", apply?: boolean }
 * Without apply it only reports what would happen. The plan is computed here from the current data.
 */
export async function POST(request) {
  const { error } = await requireAdmin();
  if (error) return error;
  try {
    const declared = Number(request.headers.get("content-length") || 0);
    if (declared > MAX_IMPORT_BYTES) return NextResponse.json({ error: "The file is too large." }, { status: 413 });
    const text = await request.text();
    if (text.length > MAX_IMPORT_BYTES) return NextResponse.json({ error: "The file is too large." }, { status: 413 });
    let body = null;
    try { body = JSON.parse(text); } catch { /* handled below */ }
    if (!body || typeof body !== "object" || Array.isArray(body)) return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });

    const onConflict = body.onConflict === "overwrite" ? "overwrite" : "skip";
    const apply = body.apply === true;
    const result = await importPromptInjections(body.data, { onConflict, apply });
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    if (apply) {
      const s = result.summary;
      await audit("prompt_injection_imported", "POST", "/api/prompt-injection/import", `Imported: ${s.new} new, ${s.overwrite} overwritten, ${s.skip} skipped (${onConflict})`);
    }
    return NextResponse.json(result);
  } catch (e) {
    console.error("[API] Failed to import prompt injections:", e);
    return NextResponse.json({ error: "Failed to import" }, { status: 500 });
  }
}
