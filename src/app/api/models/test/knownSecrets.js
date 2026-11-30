import { collectConnectionSecrets } from "@/shared/utils/testErrorFormat";

// Exact credential values that must never come back in an error string: the
// dashboard's own API keys (sent upstream as the Bearer token) and every
// stored provider key. Looked up only when a test failed, and a lookup failure
// must never mask the test result, the pattern based redaction still runs.
// Shared by every route that returns a probe result from ping.js.
export async function collectKnownSecrets() {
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
      for (const value of collectConnectionSecrets(conn)) values.add(value);
    }
  } catch {}
  return [...values].filter((value) => value.length >= 8);
}
