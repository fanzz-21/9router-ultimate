// A zero-balance (insufficient funds) account cannot recover in the 2-minute
// 403 cooldown - a deposit has to happen upstream first. These rules quarantine
// such an account for a full hour so the fallback loop skips it and reaches a
// funded account, then lets it self-heal back into rotation.
//
// Mutation-check mindset: if the new insufficient_balance / balance-is-zero
// text rules were removed, (a)/(b)/(c) would drop to the 403 status rule
// (120000) and fail; if the rules were made too broad, the quota regression (e)
// would jump to 3600000 and fail.
import { describe, expect, it } from "vitest";
import { checkFallbackError } from "../../open-sse/services/accountFallback.js";
import {
  filterAvailableAccounts,
  isAccountUnavailable,
  getUnavailableUntil,
} from "../../open-sse/services/accountFallback.js";

const ONE_HOUR_MS = 60 * 60 * 1000;
const TWO_MIN_MS = 2 * 60 * 1000;

describe("checkFallbackError - insufficient balance quarantine", () => {
  it("(a) quarantines the gonkarouter insufficient_balance 403 body for 1 hour", () => {
    const body = JSON.stringify({
      error: {
        code: "insufficient_balance",
        message: "balance is zero, please deposit first",
      },
    });
    const result = checkFallbackError(403, body);
    expect(result.shouldFallback).toBe(true);
    expect(result.cooldownMs).toBe(ONE_HOUR_MS);
    expect(result.cooldownMs).toBe(3600000);
  });

  it("(b) quarantines a 'balance is zero' message for 1 hour", () => {
    const result = checkFallbackError(403, "balance is zero, please deposit first");
    expect(result.shouldFallback).toBe(true);
    expect(result.cooldownMs).toBe(3600000);
  });

  it("(c) matches the log-shaped [403] string for 1 hour", () => {
    const logLine = '[403]: {"error":{"code":"insufficient_balance","message":"balance is zero, please deposit first"}}';
    const result = checkFallbackError(403, logLine);
    expect(result.shouldFallback).toBe(true);
    expect(result.cooldownMs).toBe(3600000);
  });

  it("matches the insufficient_balance code token regardless of case", () => {
    const result = checkFallbackError(403, "Error: INSUFFICIENT_BALANCE on account");
    expect(result.cooldownMs).toBe(3600000);
  });

  it("(d) regression: a plain 403 with unrelated text keeps the 2-minute cooldown", () => {
    const result = checkFallbackError(403, "forbidden");
    expect(result.shouldFallback).toBe(true);
    expect(result.cooldownMs).toBe(TWO_MIN_MS);
    expect(result.cooldownMs).toBe(120000);
    expect(result.cooldownMs).not.toBe(3600000);
  });

  it("(e) regression/narrowness: a normal quota-exceeded 403 keeps the 2-minute cooldown", () => {
    const result = checkFallbackError(403, "You exceeded your current quota");
    expect(result.shouldFallback).toBe(true);
    expect(result.cooldownMs).toBe(120000);
    expect(result.cooldownMs).not.toBe(3600000);
  });

  it("(e) regression/narrowness: the insufficient_quota code token keeps the 2-minute cooldown", () => {
    const body = JSON.stringify({
      error: { code: "insufficient_quota", message: "You exceeded your current quota" },
    });
    const result = checkFallbackError(403, body);
    expect(result.cooldownMs).toBe(120000);
    expect(result.cooldownMs).not.toBe(3600000);
  });
});

describe("account selection - a 1h-quarantined account is skipped, funded one is returned", () => {
  it("(f) filterAvailableAccounts drops the quarantined account and keeps the funded one", () => {
    const quarantined = { id: "dead", rateLimitedUntil: getUnavailableUntil(ONE_HOUR_MS) };
    const funded = { id: "funded", rateLimitedUntil: null };

    const available = filterAvailableAccounts([quarantined, funded]);

    expect(available).toHaveLength(1);
    expect(available[0].id).toBe("funded");
  });

  it("(f) isAccountUnavailable is true for the ~1h value and false for a funded (null) account", () => {
    const quarantineUntil = getUnavailableUntil(ONE_HOUR_MS);
    expect(isAccountUnavailable(quarantineUntil)).toBe(true);
    expect(isAccountUnavailable(null)).toBe(false);
  });

  it("getUnavailableUntil produces a timestamp ~1h in the future", () => {
    const before = Date.now();
    const untilMs = new Date(getUnavailableUntil(ONE_HOUR_MS)).getTime();
    const after = Date.now();
    // Tolerate scheduling jitter between the two Date.now() reads.
    expect(untilMs).toBeGreaterThanOrEqual(before + ONE_HOUR_MS - 1000);
    expect(untilMs).toBeLessThanOrEqual(after + ONE_HOUR_MS + 1000);
  });
});
