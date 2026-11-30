import { NextResponse } from "next/server";
import { pingModelByKind } from "./ping";
import { sanitizeTestResult, sanitizeErrorText, classifyTestError, keepTokensForModel } from "@/shared/utils/testErrorFormat";
import { collectKnownSecrets } from "./knownSecrets";

export const dynamic = "force-dynamic";

// POST /api/models/test - Ping a single model via internal completions or embeddings
export async function POST(request) {
  let keep = [];
  try {
    const { model, kind } = await request.json();
    keep = keepTokensForModel(model);
    if (!model) return NextResponse.json({ error: "Model required" }, { status: 400 });
    const result = await pingModelByKind(model, kind || "llm");
    if (result?.ok) return NextResponse.json(result);
    return NextResponse.json(sanitizeTestResult(result, await collectKnownSecrets(), { keep }));
  } catch (err) {
    const error = sanitizeErrorText(err?.message || "Model test failed", { secrets: await collectKnownSecrets(), keep });
    return NextResponse.json({ ok: false, error, stage: classifyTestError({ error }) }, { status: 500 });
  }
}
