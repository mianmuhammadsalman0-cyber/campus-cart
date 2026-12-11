import { afterEach, describe, expect, it } from "vitest";
import {
  checkRateLimit,
  clientIdentifierFromHeaders,
  describeRateLimit,
  rateLimitKey,
  resetRateLimits,
} from "./rate-limit";

afterEach(() => resetRateLimits());

describe("checkRateLimit", () => {
  it("allows requests up to the limit and then blocks", () => {
    const options = { key: "login:1", limit: 2, windowMs: 1_000, now: 0 };
    expect(checkRateLimit(options).allowed).toBe(true);
    expect(checkRateLimit(options).allowed).toBe(true);
    const blocked = checkRateLimit(options);
    expect(blocked.allowed).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(blocked.retryAfterMs).toBe(1_000);
  });

  it("resets once the window elapses", () => {
    const options = { key: "login:2", limit: 1, windowMs: 1_000, now: 0 };
    expect(checkRateLimit(options).allowed).toBe(true);
    expect(checkRateLimit(options).allowed).toBe(false);
    expect(checkRateLimit({ ...options, now: 1_000 }).allowed).toBe(true);
  });

  it("allows every request when the configuration is invalid", () => {
    expect(checkRateLimit({ key: "x", limit: 0, windowMs: 1_000 }).allowed).toBe(true);
    expect(checkRateLimit({ key: "x", limit: 5, windowMs: -1 }).allowed).toBe(true);
  });

  it("tracks remaining quota", () => {
    const options = { key: "offer:1", limit: 3, windowMs: 1_000, now: 5 };
    expect(checkRateLimit(options).remaining).toBe(2);
    expect(checkRateLimit(options).remaining).toBe(1);
    expect(checkRateLimit(options).remaining).toBe(0);
  });
});

describe("rateLimitKey", () => {
  it("combines scope and identifier", () => {
    expect(rateLimitKey("login", "1.2.3.4")).toBe("login:1.2.3.4");
  });
});

describe("describeRateLimit", () => {
  it("produces a friendly retry message", () => {
    expect(describeRateLimit({ allowed: false, limit: 5, remaining: 0, retryAfterMs: 4_200 }))
      .toBe("Too many attempts. Please try again in 5 seconds.");
    expect(describeRateLimit({ allowed: false, limit: 5, remaining: 0, retryAfterMs: 1_000 }))
      .toBe("Too many attempts. Please try again in 1 second.");
  });
});

describe("clientIdentifierFromHeaders", () => {
  it("prefers the first forwarded address", () => {
    const headers = new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.1" });
    expect(clientIdentifierFromHeaders(headers)).toBe("203.0.113.9");
  });

  it("falls back to real-ip, cloudflare, then local", () => {
    expect(clientIdentifierFromHeaders(new Headers({ "x-real-ip": "198.51.100.4" }))).toBe("198.51.100.4");
    expect(clientIdentifierFromHeaders(new Headers({ "cf-connecting-ip": "198.51.100.5" }))).toBe("198.51.100.5");
    expect(clientIdentifierFromHeaders(new Headers())).toBe("local");
  });
});
