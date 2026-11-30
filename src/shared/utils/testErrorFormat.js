// Pure helpers for showing a failed model test.
//
// Used by the /api/models/test route (server) and by the provider model rows
// (client). The route redacts and trims every error string before it leaves
// the process, and the client runs the same pass again before rendering, so a
// secret echoed back by an upstream never reaches the screen.
//
// No React, no DOM, no imports: safe to load from both sides and from tests.

export const ERROR_PREVIEW_CHARS = 300;
export const ERROR_FULL_CHARS = 1000;

const REDACTED = "[redacted]";

export const TEST_STAGE_LABELS = {
  auth: "Key rejected",
  model: "Model or request rejected",
  rate_limit: "Rate limited",
  upstream: "Upstream error",
  network: "Connection failed",
  proxy: "Proxy failed",
  timeout: "Test timed out",
  unknown: "Test failed",
};

export function getStageLabel(stage) {
  return TEST_STAGE_LABELS[stage] || TEST_STAGE_LABELS.unknown;
}

// Names whose value must never be shown, in JSON, query strings or headers.
const SECRET_NAMES =
  "api[_-]?key|apikey|x-api-key|access[_-]?token|refresh[_-]?token|id[_-]?token|auth[_-]?token|token|secret|client[_-]?secret|password|passwd|authorization|proxy-authorization|cookie|session[_-]?id";

const RE_URL_CREDENTIALS = /([a-z][a-z0-9+.-]*:\/\/)[^\/\s?#@]*@/gi;
const RE_BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]{6,}/gi;
// "name": "value", name=value, name: value. The optional scheme keeps
// "Authorization: Bearer abc" from leaving the token behind.
const RE_NAMED_VALUE = new RegExp(
  `(["']?\\b(?:${SECRET_NAMES})["']?\\s*[:=]\\s*)(["']?)(?:(?:Bearer|Basic)\\s+)?[^"'\\s,;&}]+`,
  "gi",
);
const RE_QUERY_KEY = /([?&](?:key|sig|signature)=)[^&\s"']+/gi;
const RE_PREFIXED_KEY =
  /\b(?:sk|pk|rk|key|gsk|xai|hf|ghp|gho|ghs|glpat|nvapi|pplx|fw|r8)[-_][A-Za-z0-9][A-Za-z0-9_-]{9,}/gi;
const RE_GOOGLE_KEY = /\bAIza[0-9A-Za-z_-]{30,}/g;
const RE_JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}/g;
const RE_LONG_TOKEN = /[A-Za-z0-9+_=-]{32,}/g;

function looksLikeSecretToken(token) {
  if (!/\d/.test(token)) return false;
  if (/^[a-f0-9]+$/i.test(token)) return true;
  return /[a-z]/.test(token) && /[A-Z]/.test(token);
}

/**
 * Replace anything that looks like a credential with "[redacted]".
 * `secrets` is a list of exact values to remove (for example the connection's
 * own API key); values shorter than 4 chars are ignored to avoid wrecking the
 * message.
 */
export function redactSecrets(text, secrets = []) {
  if (text === null || text === undefined) return "";
  let out = typeof text === "string" ? text : String(text);

  for (const secret of Array.isArray(secrets) ? secrets : []) {
    if (typeof secret === "string" && secret.length >= 4 && out.includes(secret)) {
      out = out.split(secret).join(REDACTED);
    }
  }

  out = out.replace(RE_URL_CREDENTIALS, `$1${REDACTED}@`);
  out = out.replace(RE_BEARER, `$1 ${REDACTED}`);
  out = out.replace(RE_NAMED_VALUE, `$1$2${REDACTED}`);
  out = out.replace(RE_QUERY_KEY, `$1${REDACTED}`);
  out = out.replace(RE_JWT, REDACTED);
  out = out.replace(RE_GOOGLE_KEY, REDACTED);
  out = out.replace(RE_PREFIXED_KEY, REDACTED);
  out = out.replace(RE_LONG_TOKEN, (token) => (looksLikeSecretToken(token) ? REDACTED : token));
  return out;
}

/** Strip HTML and control characters, collapse whitespace. Does not redact. */
export function cleanErrorText(text) {
  if (text === null || text === undefined) return "";
  let out = typeof text === "string" ? text : String(text);
  out = out.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, " ");
  out = out.replace(/<!--[\s\S]*?-->/g, " ");
  out = out.replace(/<\/?[a-z!][^>]*>/gi, " ");
  out = out.replace(/<[a-z!\/][^>]*$/i, " ");
  // eslint-disable-next-line no-control-regex
  out = out.replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g, " ");
  return out.replace(/\s+/g, " ").trim();
}

/** Cut to `max` characters, adding an ellipsis, never splitting a surrogate pair. */
export function truncateError(text, max = ERROR_PREVIEW_CHARS) {
  const value = text === null || text === undefined ? "" : String(text);
  if (value.length <= max) return value;
  let end = Math.max(0, max - 1);
  const last = value.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return `${value.slice(0, end).trimEnd()}\u2026`;
}

/** Clean, redact and cap a raw error string (default cap is the 1000 char full view). */
export function sanitizeErrorText(text, { secrets = [], max = ERROR_FULL_CHARS } = {}) {
  return truncateError(redactSecrets(cleanErrorText(text), secrets), max);
}

/** Map a status code and message to a stage name. */
export function classifyTestError({ status, error } = {}) {
  const code = Number(status);
  if (Number.isFinite(code) && code > 0) {
    if (code === 401 || code === 403) return "auth";
    if (code === 400 || code === 404) return "model";
    if (code === 402 || code === 429) return "rate_limit";
    if (code >= 500 && code <= 599) return "upstream";
  }
  const msg = String(error || "").toLowerCase();
  if (!msg) return "unknown";
  if (msg.includes("proxy")) return "proxy";
  if (/econnrefused|econnreset|enotfound|eai_again|dns|fetch failed|failed to fetch|networkerror|network error|connect timeout|connection (refused|reset|closed)/.test(msg)) return "network";
  if (/timeout|timed out|aborted|aborterror/.test(msg)) return "timeout";
  if (/unauthorized|forbidden|invalid api key|incorrect api key|invalid key|invalid token|authentication/.test(msg)) return "auth";
  if (/rate limit|rate_limit|quota|too many requests|insufficient/.test(msg)) return "rate_limit";
  if (/model.*(not found|does not exist|not exist|unsupported|not supported)|not found/.test(msg)) return "model";
  if (/server error|bad gateway|service unavailable|upstream/.test(msg)) return "upstream";
  return "unknown";
}

function splitHttpPrefix(error) {
  const match = /^\s*HTTP\s+(\d{3})\s*:?\s*/i.exec(String(error || ""));
  if (!match) return { httpStatus: null, rest: String(error || "") };
  return { httpStatus: Number(match[1]), rest: String(error).slice(match[0].length) };
}

function toLatency(value) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
}

/**
 * Build the display fields for one failed test.
 * Returns { stage, label, message, httpStatus, latencyMs, truncated, full }:
 * `message` is the preview (about 300 chars), `full` the expandable text
 * (about 1000 chars), `truncated` is true when `full` is longer than `message`.
 */
export function formatTestError({ status, error, latencyMs, stage, secrets = [] } = {}) {
  const { httpStatus: prefixed, rest } = splitHttpPrefix(error);
  const code = Number(status);
  const httpStatus = Number.isFinite(code) && code >= 100 && code <= 599 ? code : prefixed;
  const full = sanitizeErrorText(rest, { secrets, max: ERROR_FULL_CHARS });
  const message = truncateError(full, ERROR_PREVIEW_CHARS);
  const resolvedStage = TEST_STAGE_LABELS[stage]
    ? stage
    : classifyTestError({ status: httpStatus, error: rest });
  return {
    stage: resolvedStage,
    label: getStageLabel(resolvedStage),
    message,
    httpStatus,
    latencyMs: toLatency(latencyMs),
    truncated: full.length > message.length,
    full,
  };
}

/**
 * Turn the JSON answer of POST /api/models/test into the per-model result the
 * rows keep: { status: "ok" | "error", message, httpStatus, stage, latencyMs }.
 * `message` holds the safe full text (<= 1000 chars); rows show a preview.
 */
export function buildModelTestResult(data) {
  const body = data && typeof data === "object" ? data : {};
  const latencyMs = toLatency(body.latencyMs);
  if (body.ok) {
    return { status: "ok", message: "", httpStatus: Number(body.status) || null, stage: "ok", latencyMs };
  }
  const info = formatTestError({
    status: body.status,
    error: body.error || "Model not reachable",
    latencyMs,
    stage: body.stage,
  });
  return {
    status: "error",
    message: info.full,
    httpStatus: info.httpStatus,
    stage: info.stage,
    latencyMs: info.latencyMs,
  };
}

/** Result for a request that never produced a usable JSON answer. */
export function buildTransportFailure(error, { responseStatus } = {}) {
  const raw = error?.message || (typeof error === "string" ? error : "") || "Network error";
  const info = formatTestError({ status: responseStatus, error: raw });
  return {
    status: "error",
    message: info.full,
    httpStatus: info.httpStatus,
    stage: responseStatus ? info.stage : (info.stage === "unknown" ? "network" : info.stage),
    latencyMs: null,
  };
}

/** One line for the page-level hint: "HTTP 401: message" (safe text only). */
export function describeTestFailure(result) {
  if (!result || result.status !== "error") return "";
  const text = sanitizeErrorText(result.message, { max: ERROR_FULL_CHARS });
  if (result.httpStatus) return text ? `HTTP ${result.httpStatus}: ${text}` : `HTTP ${result.httpStatus}`;
  return text || getStageLabel(result.stage);
}

/**
 * POST /api/models/test and always resolve to a result object, including when
 * the dashboard route itself fails or answers with something that is not JSON.
 */
export async function runModelTest(body, fetchImpl = globalThis.fetch) {
  let res;
  try {
    res = await fetchImpl("/api/models/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (err) {
    return buildTransportFailure(err);
  }
  let data;
  try {
    data = await res.json();
  } catch {
    return buildTransportFailure(
      "The dashboard answered with an unreadable response",
      { responseStatus: res.status },
    );
  }
  return buildModelTestResult(data);
}

/**
 * Server-side shaping of a ping result. Passing results are returned as they
 * are; failing ones get a cleaned, redacted, capped `error` string and a
 * `stage` so clients can label the failure without re-parsing it.
 */
export function sanitizeTestResult(result, secrets = []) {
  if (!result || typeof result !== "object" || result.ok) return result;
  const error = sanitizeErrorText(result.error || "Model not reachable", { secrets, max: ERROR_FULL_CHARS });
  const { httpStatus } = splitHttpPrefix(error);
  const status = Number(result.status) > 0 ? Number(result.status) : httpStatus;
  return { ...result, error, stage: classifyTestError({ status, error }) };
}
