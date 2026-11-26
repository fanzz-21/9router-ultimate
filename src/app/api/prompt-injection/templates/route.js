import { NextResponse } from "next/server";
import { deletePromptTemplate, getPromptTemplates, savePromptTemplate } from "@/lib/db/repos/promptInjectionRepo";
import { audit, requireAdmin } from "../_shared";

export const dynamic = "force-dynamic";

const path = "/api/prompt-injection/templates";

/** GET - the prompt library. */
export async function GET() {
  const { error } = await requireAdmin();
  if (error) return error;
  try {
    return NextResponse.json({ templates: Object.values(await getPromptTemplates()) });
  } catch (e) {
    console.error("[API] Failed to read the prompt library:", e);
    return NextResponse.json({ error: "Failed to read the prompt library" }, { status: 500 });
  }
}

/** PUT body: { name, mode, content?, turns?, position? } - save (or replace) a library entry. */
export async function PUT(request) {
  const { error } = await requireAdmin();
  if (error) return error;
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    const { name, ...input } = body;
    const result = await savePromptTemplate(name, input);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    await audit("prompt_injection_library_changed", "PUT", path, `Saved library entry "${result.entry.name}" (${result.entry.mode})`);
    return NextResponse.json({ template: result.entry });
  } catch (e) {
    console.error("[API] Failed to save a library entry:", e);
    return NextResponse.json({ error: "Failed to save the library entry" }, { status: 500 });
  }
}

/** DELETE ?name=... */
export async function DELETE(request) {
  const { error } = await requireAdmin();
  if (error) return error;
  try {
    const name = new URL(request.url).searchParams.get("name") || "";
    if (!name) return NextResponse.json({ error: "name is required" }, { status: 400 });
    if (!(await deletePromptTemplate(name))) return NextResponse.json({ error: "Not found" }, { status: 404 });
    await audit("prompt_injection_library_changed", "DELETE", path, `Removed library entry "${name.slice(0, 80)}"`);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[API] Failed to delete a library entry:", e);
    return NextResponse.json({ error: "Failed to delete the library entry" }, { status: 500 });
  }
}
