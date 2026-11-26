import { NextResponse } from "next/server";
import { recordSecurityEvent } from "@/lib/db/repos/securityLogRepo";
import { getSessionContext } from "@/lib/auth/dashboardPermissions";

// Prompt Injection changes the content of requests made by other people and other keys, so every
// route here is administrator-only. None of them has an API-key permission rule on purpose:
// src/lib/auth/permissionPaths.js denies any /api/* path that is not listed, so a key session gets
// 403. The check below repeats it, so the rule still holds if that table changes.
export async function requireAdmin() {
  const ctx = await getSessionContext();
  if (ctx.session?.role === "apikey") {
    return { error: NextResponse.json({ error: "Prompt Injection is available to administrators only" }, { status: 403 }) };
  }
  return { ctx };
}

/** Audit trail. Best effort, and the detail never contains prompt text. */
export async function audit(type, method, path, detail) {
  try {
    await recordSecurityEvent({ type, severity: "warn", actor: "Password user", method, path, detail });
  } catch {
    // Auditing is best effort.
  }
}
