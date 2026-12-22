import type { Analysis } from "./validate";
import type { Route } from "./route";

// Google Analytics 4. See docs/ANALYTICS.md for what each event means and how to read the reports.
//
// Privacy rules this file enforces:
// - The URL fragment (#p3=…, the payload) is never sent: page_location is built from origin + path only,
//   and enhanced measurement (which would read location.href on every history change) is off on the stream.
// - No payload text, custom_id, URL or emoji is sent; only counts, enums and preset ids.
// - The referrer is reduced to its origin.
// - Google signals and ad personalization are off.

export const MEASUREMENT_ID: string = "G-HDNX1KBWHG";
export const PROD_HOST = "discord.cp20.dev";
/** `localStorage.setItem("ga-debug", "on")` sends events from any host with debug_mode, visible in GA DebugView */
const DEBUG_KEY = "ga-debug";

export type PayloadMode = "v2" | "classic" | "modal" | "invalid";
export type Source = Route | "examples_menu";

/**
 * Every event and its parameters. Parameters are the only values that leave the browser,
 * so adding one here is a privacy decision: keep them to enums, ids from presets.ts, and numbers.
 */
export interface Events {
  page_view: { page_type: Route; page_location: string; page_title: string; page_referrer?: string };
  /** Landed on a link with a payload fragment (or one in a retired format) */
  shared_link_open: { result: "ok" | "unreadable" | "retired"; payload_mode?: PayloadMode };
  /** First edit made by the user in this page load */
  edit_start: { entry_source: EntrySource; edit_method: "type" | "paste" | "drop" | "other" };
  /** Copy link succeeded */
  share: { method: "button" | "shortcut"; payload_mode: PayloadMode; link_length: number; over_discord_limit: "yes" | "no"; warning_count: number };
  share_error: { method: "button" | "shortcut" };
  /** A preset loaded into the editor: from the Examples menu, or "Open in editor" on Gallery / Docs */
  example_open: { example_id: string; source: Source };
  format_json: { result: "ok" | "syntax_error" };
  inspect_toggle: { inspect_state: "on" | "off" };
  inspect_jump: Record<string, never>;
  issue_jump: { issue_kind: "error" | "warning" };
  theme_change: { theme: "dark" | "light" };
  /** Clicked a button or select in a rendered message */
  preview_interact: { source: Route };
  /** Copy button on a Docs code block */
  code_copy: { source: Route };
  outbound_click: { link_domain: string; link_position: "header" };
  /** Rendering of the current payload switched to an error state (debounced, once per kind per load) */
  payload_error: { error_kind: "syntax" | "structure"; error_count: number };
  web_vital: { metric_name: "LCP" | "CLS" | "INP" | "FCP" | "TTFB"; vital_value: number; metric_rating: "good" | "needs-improvement" | "poor"; page_type: Route };
}
export type EntrySource = "link" | "draft" | "default";

/** Custom dimensions and metrics to register on the property (scripts/ga-setup.ts reads this) */
export const CUSTOM_DIMENSIONS = [
  ["page_type", "Page type", "editor / gallery / docs"],
  ["result", "Result", "Outcome of shared_link_open or format_json"],
  ["payload_mode", "Payload mode", "v2 (Components V2) / classic / modal / invalid"],
  ["entry_source", "Entry source", "Where the editor text came from at load: link / draft / default"],
  ["edit_method", "Edit method", "type / paste / drop"],
  ["method", "Share method", "button / shortcut (Ctrl+S)"],
  ["over_discord_limit", "Over Discord limit", "Share link longer than 2,000 characters"],
  ["example_id", "Example id", "Preset id from src/presets.ts"],
  ["source", "Source", "Where the action happened: examples_menu / editor / gallery / docs"],
  ["inspect_state", "Inspect state", "on / off"],
  ["issue_kind", "Issue kind", "error / warning"],
  ["theme", "Theme", "dark / light"],
  ["error_kind", "Error kind", "syntax / structure"],
  ["link_domain", "Link domain", "Outbound link domain"],
  ["link_position", "Link position", "Where the outbound link sits"],
  ["metric_name", "Web vital name", "LCP / CLS / INP / FCP / TTFB"],
  ["metric_rating", "Web vital rating", "good / needs-improvement / poor"],
] as const;
export const CUSTOM_USER_DIMENSIONS = [["preferred_theme", "Preferred theme", "Theme in use (dark / light)"]] as const;
export const CUSTOM_METRICS = [
  ["link_length", "Share link length", "Characters in the copied share URL", "STANDARD"],
  ["warning_count", "Warning count", "Discord API warnings at share time", "STANDARD"],
  ["error_count", "Error count", "Errors when the payload stopped rendering", "STANDARD"],
  ["vital_value", "Web vital value", "ms for LCP/INP/FCP/TTFB, CLS × 1000", "STANDARD"],
] as const;
export const KEY_EVENTS = ["share", "example_open", "edit_start"] as const;

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
  }
}

let enabled = false;

function debugOn(): boolean {
  try {
    return localStorage.getItem(DEBUG_KEY) === "on";
  } catch {
    return false;
  }
}

/** origin + path, plus utm_* query parameters. Never the fragment. */
export function cleanLocation(href: string): string {
  const url = new URL(href);
  const keep = new URLSearchParams();
  for (const [k, v] of url.searchParams) if (k.startsWith("utm_")) keep.set(k, v);
  const q = keep.toString();
  return url.origin + url.pathname + (q ? `?${q}` : "");
}

export function cleanReferrer(referrer: string): string | undefined {
  try {
    return referrer ? new URL(referrer).origin + "/" : undefined;
  } catch {
    return undefined;
  }
}

export function initAnalytics(theme: "dark" | "light") {
  if (!/^G-[A-Z0-9]+$/.test(MEASUREMENT_ID) || MEASUREMENT_ID === "G-XXXXXXXXXX") return; // not set up yet (scripts/ga-setup.ts)
  const debug = debugOn();
  if (location.hostname !== PROD_HOST && !debug) return;
  if (navigator.webdriver && !debug) return; // headless smoke tests and crawlers
  enabled = true;
  window.dataLayer = window.dataLayer || [];
  // gtag.js only understands Arguments objects in dataLayer, not arrays
  window.gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params
    window.dataLayer!.push(arguments);
  };
  window.gtag("js", new Date());
  window.gtag("config", MEASUREMENT_ID, {
    send_page_view: false,
    page_location: cleanLocation(location.href),
    page_referrer: cleanReferrer(document.referrer),
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    ...(debug ? { debug_mode: true } : {}),
  });
  setTheme(theme);
  const load = () => {
    const s = document.createElement("script");
    s.async = true;
    s.src = `https://www.googletagmanager.com/gtag/js?id=${MEASUREMENT_ID}`;
    document.head.append(s);
  };
  // Keep gtag.js off the critical path; events queue in dataLayer until it arrives
  if ("requestIdleCallback" in window) requestIdleCallback(load, { timeout: 3000 });
  else setTimeout(load, 1500);
  void import("web-vitals").then(({ onLCP, onCLS, onINP, onFCP, onTTFB }) => {
    const send = (m: { name: string; value: number; rating: string }) =>
      track("web_vital", {
        metric_name: m.name as Events["web_vital"]["metric_name"],
        vital_value: Math.round(m.name === "CLS" ? m.value * 1000 : m.value),
        metric_rating: m.rating as Events["web_vital"]["metric_rating"],
        page_type: currentRoute,
      });
    onLCP(send);
    onCLS(send);
    onINP(send);
    onFCP(send);
    onTTFB(send);
  });
}

let currentRoute: Route = "editor";

export function track<K extends keyof Events>(name: K, params: Events[K]) {
  if (!enabled) return;
  window.gtag!("event", name, params);
}

export function trackPageView(route: Route, title: string, first: boolean) {
  currentRoute = route;
  if (!enabled) return;
  const page_location = cleanLocation(location.href);
  // Later events (web vitals, clicks) attribute to the page being viewed
  window.gtag!("set", { page_location, page_title: title });
  track("page_view", { page_type: route, page_location, page_title: title, ...(first ? { page_referrer: cleanReferrer(document.referrer) } : {}) });
}

export function setTheme(theme: "dark" | "light") {
  if (!enabled) return;
  window.gtag!("set", "user_properties", { preferred_theme: theme });
}

export function payloadMode(analysis: Analysis): PayloadMode {
  return analysis.kind === "ok" ? analysis.stats.mode : "invalid";
}
