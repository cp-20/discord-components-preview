import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { CUSTOM_DIMENSIONS, CUSTOM_METRICS, CUSTOM_USER_DIMENSIONS, KEY_EVENTS, cleanLocation, cleanReferrer } from "../src/analytics";

describe("cleanLocation", () => {
  it("never keeps the payload fragment", () => {
    expect(cleanLocation("https://discord.cp20.dev/#p3=abc")).toBe("https://discord.cp20.dev/");
    expect(cleanLocation("https://discord.cp20.dev/docs?x=1#p3=abc")).toBe("https://discord.cp20.dev/docs");
  });
  it("keeps utm_* only", () => {
    expect(cleanLocation("https://discord.cp20.dev/?utm_source=x&secret=1#p3=a")).toBe("https://discord.cp20.dev/?utm_source=x");
  });
});

describe("cleanReferrer", () => {
  it("reduces to the origin", () => {
    expect(cleanReferrer("https://discord.com/channels/1/2")).toBe("https://discord.com/");
    expect(cleanReferrer("")).toBeUndefined();
  });
});

// GA silently drops parameters that are not registered, so every parameter sent must be registered (or built in)
describe("event schema", () => {
  const source = readFileSync(new URL("../src/analytics.ts", import.meta.url), "utf8");
  const body = /export interface Events \{([\s\S]*?)\n\}/.exec(source)![1];
  const params = new Set<string>();
  for (const m of body.matchAll(/^\s+\w+: (?:\{([^}]*)\}|Record<string, never>);/gm)) {
    for (const p of (m[1] ?? "").matchAll(/(\w+)\??:/g)) params.add(p[1]);
  }
  const builtIn = new Set(["page_location", "page_title", "page_referrer"]);
  const registered = new Set<string>([...CUSTOM_DIMENSIONS, ...CUSTOM_METRICS].map((d) => d[0]));

  it("registers every parameter", () => {
    expect(params.size).toBeGreaterThan(10);
    expect([...params].filter((p) => !builtIn.has(p) && !registered.has(p))).toEqual([]);
  });
  it("registers nothing unused", () => {
    expect([...registered].filter((p) => !params.has(p))).toEqual([]);
  });
  it("fits GA4 limits and naming rules", () => {
    const all = [...CUSTOM_DIMENSIONS, ...CUSTOM_USER_DIMENSIONS, ...CUSTOM_METRICS];
    expect(new Set(all.map((d) => d[0])).size).toBe(all.length);
    for (const [name, display] of all) {
      expect(name).toMatch(/^[a-z][a-z0-9_]{0,39}$/);
      expect(display.length).toBeLessThanOrEqual(82);
    }
    expect(CUSTOM_DIMENSIONS.length).toBeLessThanOrEqual(50);
    expect(CUSTOM_METRICS.length).toBeLessThanOrEqual(50);
    const events = [...body.matchAll(/^\s{2}(\w+):/gm)].map((m) => m[1]);
    for (const k of KEY_EVENTS) expect(events).toContain(k);
  });
});

describe("CSP", () => {
  const headers = readFileSync(new URL("../public/_headers", import.meta.url), "utf8");
  it("allows gtag.js and the collect endpoints", () => {
    expect(headers).toMatch(/script-src[^;]*https:\/\/www\.googletagmanager\.com/);
    expect(headers).toMatch(/connect-src[^;]*https:\/\/\*\.google-analytics\.com/);
  });
});
