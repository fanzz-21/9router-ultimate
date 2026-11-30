import { NextResponse } from "next/server";
import { pingModelByKind } from "./ping";
import { sanitizeTestResult, sanitizeErrorText, classifyTestError } from "@/shared/utils/testErrorFormat";

export const dynamic = "force-dynamic";

// Exact credential values that must never come back in an error string: the
// dashboard's own API keys (sent upstream as the Bearer token) and every
// stored provider key. Looked up only when a test failed, and a lookup failure
// must never mask the test result, the pattern based redaction still runs.
async function collectKnownSecrets() {
  const values = new Set();
  let db = null;
  try {
    db = await import("@/lib/localDb");
  } catch {
    return [];
  }
  try {
    for (const entry of (await db.getApiKeys()) || []) {
      if (typeof entry?.key === "string") values.add(entry.key);
    }
  } catch {}
  try {
    for (const conn of (await db.getProviderConnections()) || []) {
      for (const field of ["apiKey", "accessToken", "refreshToken"]) {
        if (typeof conn?.[field] === "string") values.add(conn[field]);
      }
    }
  } catch {}
  return [...values].filter((value) => value.length >= 8);
}

// POST /api/models/test - Ping a single model via internal completions or embeddings
export async function POST(request) {
  try {
    const { model, kind } = await request.json();
    if (!model) return NextResponse.json({ error: "Model required" }, { status: 400 });
    const result = await pingModelByKind(model, kind || "llm");
    if (result?.ok) return NextResponse.json(result);
    return NextResponse.json(sanitizeTestResult(result, await collectKnownSecrets()));
  } catch (err) {
    const error = sanitizeErrorText(err?.message || "Model test failed", { secrets: await collectKnownSecrets() });
    return NextResponse.json({ ok: false, error, stage: classifyTestError({ error }) }, { status: 500 });
  }
}
