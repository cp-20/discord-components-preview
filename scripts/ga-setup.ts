// Creates or updates the GA4 property for discord.cp20.dev so it matches src/analytics.ts. Safe to rerun.
//
//   node scripts/ga-setup.ts
//
// Auth: gcloud's own client can't request the Analytics scope any more, so this impersonates a key-less
// service account (ga-admin@cp20-platform, Editor on GA account cp20). Your gcloud user needs
// roles/iam.serviceAccountTokenCreator on it.
// Env: GA_ACCOUNT (default 193988026, account "cp20"), GA_SERVICE_ACCOUNT, GA_QUOTA_PROJECT (GCP project billed
// for the Analytics Admin API, which must be enabled there; default cp20-platform).
// Prints the measurement ID; put it in MEASUREMENT_ID in src/analytics.ts.
import { execFileSync } from "node:child_process";
import { CUSTOM_DIMENSIONS, CUSTOM_METRICS, CUSTOM_USER_DIMENSIONS, KEY_EVENTS, PROD_HOST } from "../src/analytics.ts";

const ACCOUNT = process.env.GA_ACCOUNT ?? "193988026";
const PROPERTY_NAME = "Message Preview for Discord";
const STREAM_URI = `https://${PROD_HOST}`;
const gcloud = (...args: string[]) => execFileSync("gcloud", args, { encoding: "utf8" }).trim();
const serviceAccount = process.env.GA_SERVICE_ACCOUNT ?? "ga-admin@cp20-platform.iam.gserviceaccount.com";
const token = gcloud(
  "auth",
  "print-access-token",
  `--impersonate-service-account=${serviceAccount}`,
  "--scopes=https://www.googleapis.com/auth/analytics.edit",
  "--verbosity=error",
);
const quotaProject = process.env.GA_QUOTA_PROJECT ?? "cp20-platform";

async function api<T = any>(method: string, path: string, body?: unknown, version = "v1beta"): Promise<T> {
  const res = await fetch(`https://analyticsadmin.googleapis.com/${version}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, "x-goog-user-project": quotaProject, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json.error ?? json)}`);
  return json as T;
}

async function list<T>(path: string, key: string, version?: string): Promise<T[]> {
  const out: T[] = [];
  let pageToken = "";
  do {
    const r = await api("GET", `${path}${path.includes("?") ? "&" : "?"}pageSize=200${pageToken ? `&pageToken=${pageToken}` : ""}`, undefined, version);
    out.push(...(r[key] ?? []));
    pageToken = r.nextPageToken ?? "";
  } while (pageToken);
  return out;
}

const log = (s: string) => console.log(s);

// 1. Property
const properties = await list<{ name: string; displayName: string }>(`properties?filter=parent:accounts/${ACCOUNT}`, "properties");
let property = properties.find((p) => p.displayName === PROPERTY_NAME);
if (!property) {
  property = await api("POST", "properties", {
    parent: `accounts/${ACCOUNT}`,
    displayName: PROPERTY_NAME,
    timeZone: "Asia/Tokyo",
    currencyCode: "JPY",
    industryCategory: "TECHNOLOGY",
  });
  log(`created ${property!.name}`);
} else log(`found ${property.name}`);
const P = property!.name;

// 2. Web stream
const streams = await list<{ name: string; webStreamData?: { defaultUri: string; measurementId: string } }>(`${P}/dataStreams`, "dataStreams");
let stream = streams.find((s) => s.webStreamData?.defaultUri === STREAM_URI);
if (!stream) {
  stream = await api("POST", `${P}/dataStreams`, { type: "WEB_DATA_STREAM", displayName: PROD_HOST, webStreamData: { defaultUri: STREAM_URI } });
  log(`created ${stream!.name}`);
}
const S = stream!.name;

// 3. Enhanced measurement off: its history-change page views would read location.href (with the #p3= payload)
await api("PATCH", `${S}/enhancedMeasurementSettings?updateMask=streamEnabled`, { streamEnabled: false }, "v1alpha");
log("enhanced measurement: off");

// 4. Retention and Google signals
await api("PATCH", `${P}/dataRetentionSettings?updateMask=eventDataRetention,resetUserDataOnNewActivity`, {
  eventDataRetention: "FOURTEEN_MONTHS",
  resetUserDataOnNewActivity: true,
});
log("event data retention: 14 months");
await api("PATCH", `${P}/googleSignalsSettings?updateMask=state`, { state: "GOOGLE_SIGNALS_DISABLED" }, "v1alpha");
log("google signals: off");

// 5. Custom dimensions and metrics
const dims = await list<{ parameterName: string; scope: string }>(`${P}/customDimensions`, "customDimensions");
for (const [scope, defs] of [["EVENT", CUSTOM_DIMENSIONS], ["USER", CUSTOM_USER_DIMENSIONS]] as const) {
  for (const [parameterName, displayName, description] of defs) {
    if (dims.some((d) => d.parameterName === parameterName && d.scope === scope)) continue;
    await api("POST", `${P}/customDimensions`, { parameterName, displayName, description, scope });
    log(`dimension ${parameterName} (${scope})`);
  }
}
const metrics = await list<{ parameterName: string }>(`${P}/customMetrics`, "customMetrics");
for (const [parameterName, displayName, description, measurementUnit] of CUSTOM_METRICS) {
  if (metrics.some((m) => m.parameterName === parameterName)) continue;
  await api("POST", `${P}/customMetrics`, { parameterName, displayName, description, measurementUnit, scope: "EVENT" });
  log(`metric ${parameterName}`);
}

// 6. Key events
const keyEvents = await list<{ eventName: string }>(`${P}/keyEvents`, "keyEvents");
for (const eventName of KEY_EVENTS) {
  if (keyEvents.some((k) => k.eventName === eventName)) continue;
  await api("POST", `${P}/keyEvents`, { eventName, countingMethod: "ONCE_PER_EVENT" });
  log(`key event ${eventName}`);
}

const id = P.split("/")[1], streamId = S.split("/").pop();
log(`\nproperty ${id} / stream ${streamId} / measurement ID ${stream!.webStreamData!.measurementId}`);
log(`https://analytics.google.com/analytics/web/#/a${ACCOUNT}p${id}/reports/intelligenthome`);
