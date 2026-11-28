import { NextResponse } from "next/server";
import { getApiKeys } from "@/lib/localDb";
import {
  deletePromptInjection,
  getPromptInjectionConfig,
  getPromptTemplates,
  savePromptInjection,
} from "@/lib/db/repos/promptInjectionRepo";
import { deleteVariant, listVariants, saveVariant } from "@/lib/db/repos/promptVariantRepo";
import { deleteKeyModelInjection } from "@/lib/db/repos/promptInjectionRepo";
import { audit as writeAudit, requireAdmin } from "./_shared";

export const dynamic = "force-dynamic";

const SCOPES = new Set(["global", "key", "model", "variant", "keyModel"]);

const audit = (ctx, method, detail) => writeAudit("prompt_injection_changed", method, "/api/prompt-injection", detail);

/** GET /api/prompt-injection - the whole configuration, plus the keys it can target. */
export async function GET() {
  const { error } = await requireAdmin();
  if (error) return error;
  try {
    const [config, templates, variants] = await Promise.all([getPromptInjectionConfig(), getPromptTemplates(), listVariants()]);
    // Only id and name of each key: the secret key value never leaves the server here.
    const keys = (await getApiKeys()).map((k) => ({ id: k.id, name: k.name }));
    return NextResponse.json({ config, keys, templates: Object.values(templates), variants });
  } catch (e) {
    console.error("[API] Failed to read prompt injection:", e);
    return NextResponse.json({ error: "Failed to read prompt injection" }, { status: 500 });
  }
}

/** PUT /api/prompt-injection  body: { scope, target?, mode, content?, turns?, position?, enabled?, name? } */
export async function PUT(request) {
  const { error, ctx } = await requireAdmin();
  if (error) return error;
  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
    const { scope, target, ...input } = body;
    if (!SCOPES.has(scope)) return NextResponse.json({ error: "scope must be global, key, variant or model" }, { status: 400 });
    if (scope === "variant") {
      const saved = await saveVariant({ ...input, name: target });
      if (!saved.ok) return NextResponse.json({ error: saved.error }, { status: 400 });
      const v = saved.variant;
      await audit(ctx, "PUT", `Saved variant "${v.name}" (${v.mode}) serving ${v.model}${input.previousName ? ` (renamed from "${String(input.previousName).slice(0, 80)}")` : ""}`);
      return NextResponse.json({ variant: v });
    }
    const result = await savePromptInjection(scope, target, input);
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: 400 });
    // The detail names the target and mode only, never the prompt text.
    await audit(ctx, "PUT", `Saved ${result.entry.mode} injection for ${scope}${scope === "global" ? "" : ` "${String(target).slice(0, 80)}"`}`);
    return NextResponse.json({ entry: result.entry });
  } catch (e) {
    console.error("[API] Failed to save prompt injection:", e);
    return NextResponse.json({ error: "Failed to save prompt injection" }, { status: 500 });
  }
}

/** DELETE /api/prompt-injection?scope=key&target=<id> */
export async function DELETE(request) {
  const { error, ctx } = await requireAdmin();
  if (error) return error;
  try {
    const { searchParams } = new URL(request.url);
    const scope = searchParams.get("scope");
    const target = searchParams.get("target") || "";
    if (!SCOPES.has(scope)) return NextResponse.json({ error: "scope must be global, key, variant or model" }, { status: 400 });
    if (scope !== "global" && !target) return NextResponse.json({ error: "target is required" }, { status: 400 });
    if (scope === "variant") {
      const removed = await deleteVariant(target);
      if (!removed.ok) return NextResponse.json({ error: "Not found" }, { status: 404 });
      await audit(ctx, "DELETE", `Removed variant "${target.slice(0, 80)}"`);
      return NextResponse.json({ ok: true, keysLeftForReview: removed.keysLeftForReview });
    }
    if (scope === "keyModel") {
      const removed = await deleteKeyModelInjection(target);
      if (!removed) return NextResponse.json({ error: "Not found" }, { status: 404 });
      await audit(ctx, "DELETE", `Removed key+model injection ${target.slice(0, 120)}`);
      return NextResponse.json({ ok: true });
    }
    const removed = await deletePromptInjection(scope, target);
    if (!removed && scope !== "global") return NextResponse.json({ error: "Not found" }, { status: 404 });
    await audit(ctx, "DELETE", `Removed injection for ${scope}${scope === "global" ? "" : ` "${target.slice(0, 80)}"`}`);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[API] Failed to delete prompt injection:", e);
    return NextResponse.json({ error: "Failed to delete prompt injection" }, { status: 500 });
  }
}
