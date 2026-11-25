import { NextResponse } from "next/server";
import { getApiKeys } from "@/lib/localDb";
import {
  deletePromptInjection,
  getPromptInjectionConfig,
  savePromptInjection,
} from "@/lib/db/repos/promptInjectionRepo";
import { recordSecurityEvent } from "@/lib/db/repos/securityLogRepo";
import { getSessionContext } from "@/lib/auth/dashboardPermissions";

export const dynamic = "force-dynamic";

// Prompt Injection changes the content of requests made by other people and other keys, so it is
// administrator-only. It has no API-key permission rule on purpose: src/lib/auth/permissionPaths.js
// denies any /api/* path that is not listed, so a key session gets 403. The check below repeats it,
// so the rule still holds if that table changes.
async function requireAdmin() {
  const ctx = await getSessionContext();
  if (ctx.session?.role === "apikey") {
    return { error: NextResponse.json({ error: "Prompt Injection is available to administrators only" }, { status: 403 }) };
  }
  return { ctx };
}

const SCOPES = new Set(["global", "key", "model"]);

async function audit(ctx, method, detail) {
  try {
    await recordSecurityEvent({
      type: "prompt_injection_changed",
      severity: "warn",
      actor: "Password user",
      method,
      path: "/api/prompt-injection",
      detail,
    });
  } catch {
    // Auditing is best effort.
  }
}

/** GET /api/prompt-injection - the whole configuration, plus the keys it can target. */
export async function GET() {
  const { error } = await requireAdmin();
  if (error) return error;
  try {
    const config = await getPromptInjectionConfig();
    // Only id and name of each key: the secret key value never leaves the server here.
    const keys = (await getApiKeys()).map((k) => ({ id: k.id, name: k.name }));
    return NextResponse.json({ config, keys });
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
    if (!SCOPES.has(scope)) return NextResponse.json({ error: "scope must be global, key or model" }, { status: 400 });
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
    if (!SCOPES.has(scope)) return NextResponse.json({ error: "scope must be global, key or model" }, { status: 400 });
    if (scope !== "global" && !target) return NextResponse.json({ error: "target is required" }, { status: 400 });
    const removed = await deletePromptInjection(scope, target);
    if (!removed && scope !== "global") return NextResponse.json({ error: "Not found" }, { status: 404 });
    await audit(ctx, "DELETE", `Removed injection for ${scope}${scope === "global" ? "" : ` "${target.slice(0, 80)}"`}`);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("[API] Failed to delete prompt injection:", e);
    return NextResponse.json({ error: "Failed to delete prompt injection" }, { status: 500 });
  }
}
