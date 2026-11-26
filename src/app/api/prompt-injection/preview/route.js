import { NextResponse } from "next/server";
import { previewPromptInjectionStack } from "@/lib/db/repos/promptInjectionRepo";
import { requireAdmin } from "../_shared";

export const dynamic = "force-dynamic";

/** GET ?model=provider/model&keyId=<api key id> - what one request would receive. Nothing is sent. */
export async function GET(request) {
  const { error } = await requireAdmin();
  if (error) return error;
  try {
    const params = new URL(request.url).searchParams;
    const model = (params.get("model") || "").slice(0, 200);
    const keyId = (params.get("keyId") || "").slice(0, 200) || null;
    return NextResponse.json(await previewPromptInjectionStack({ model, apiKeyId: keyId }));
  } catch (e) {
    console.error("[API] Failed to preview the injection stack:", e);
    return NextResponse.json({ error: "Failed to preview" }, { status: 500 });
  }
}
