# Analytics

GA4 property "Message Preview for Discord": property 565718255 / web stream 16420211490 / measurement ID `G-HDNX1KBWHG`, in account cp20 (193988026). Reports use Japan time.

https://analytics.google.com/analytics/web/#/a193988026p565718255/reports/intelligenthome
The code is `src/analytics.ts`; `scripts/ga-setup.ts` creates the property (as the key-less service account `ga-admin@cp20-platform`, Editor on the GA account) and registers everything below, and is safe to rerun after editing the lists in `src/analytics.ts`. API calls are billed to the GCP project `cp20-platform` (Analytics Admin API enabled there).

## What is never sent

- The payload. It lives in the URL fragment (`#p3=…`), and `page_location` is built from origin + path (+ `utm_*`) only. Enhanced measurement is off on the stream, because its history-change page views read `location.href` and the editor rewrites the fragment on every edit.
- Payload text, `custom_id`, URLs, emoji, error messages. Events carry only enums, preset ids from `src/presets.ts` and numbers.
- The full referrer: only its origin.

Google signals and ad personalization are off. Event data is kept for 14 months.
`test/analytics.test.ts` fails if a parameter is sent without being registered, if the fragment can leak through `cleanLocation`, or if the CSP in `public/_headers` blocks gtag.

## When it runs

Only on `discord.cp20.dev`, and not under automation (`navigator.webdriver`, so `scripts/smoke.mjs` is not counted). To test from any host, run `localStorage.setItem("ga-debug", "on")` and reload: events go out with `debug_mode` and appear in Admin → DebugView. gtag.js loads on idle, after the app renders; events queue until then.

## Events

Key events: `share`, `example_open`, `edit_start`.

| Event | When | Parameters |
|---|---|---|
| `page_view` | Each route shown: editor `/`, `/gallery`, `/docs` (sent manually) | `page_type` |
| `shared_link_open` | Page loaded with `#p3=` (or a retired `#p=` / `#p2=`) | `result` ok / unreadable / retired, `payload_mode` |
| `edit_start` | First edit the user makes in this page load | `entry_source` link / draft / default, `edit_method` type / paste / drop |
| `share` | Copy link succeeded | `method` button / shortcut, `payload_mode`, `link_length`, `over_discord_limit`, `warning_count` |
| `share_error` | Clipboard copy failed | `method` |
| `example_open` | Example loaded from the Examples menu, or "Open in editor" on Gallery / Docs | `example_id`, `source` examples_menu / gallery / docs |
| `format_json` | Format button | `result` ok / syntax_error |
| `inspect_toggle` / `inspect_jump` | Inspect mode switched / an element picked | `inspect_state` |
| `issue_jump` | An error or warning clicked to jump to its JSON | `issue_kind` |
| `payload_error` | Preview turned into an error list and stayed so for 3 s (once per kind per load) | `error_kind` syntax / structure, `error_count` |
| `preview_interact` | Button or select clicked in a rendered message | `source` |
| `code_copy` | Copy on a Docs code block | `source` |
| `theme_change` | Theme button | `theme`; the user property `preferred_theme` follows it |
| `outbound_click` | GitHub link in the header | `link_domain`, `link_position` |
| `web_vital` | LCP, CLS, INP, FCP, TTFB from `web-vitals` | `metric_name`, `vital_value` (ms; CLS × 1000), `metric_rating`, `page_type` |

`payload_mode` is `v2` (Components V2), `classic`, `modal`, or `invalid` (does not render).

Custom metrics: `link_length`, `warning_count`, `error_count`, `vital_value`. Sum them only together with a filter: `vital_value` mixes units unless split by `metric_name`.

## Reading it

- **Does the tool get used, or only opened?** `edit_start` users ÷ editor `page_view` users, split by `entry_source`. Low values from `link` are fine: people opening a shared link often only look.
- **Sharing loop.** `share` (count, `method`, `payload_mode`) against `shared_link_open` with `result = ok`. Opens per share is a rough virality measure; a share link can be opened by many people or none.
- **Links too long to paste.** `share` with `over_discord_limit = yes`, or the `link_length` distribution. A high rate argues for shorter links.
- **Examples.** `example_open` by `example_id` and `source`: which presets people start from, and whether Gallery / Docs lead into the editor.
- **Where people get stuck.** `payload_error` by `error_kind`, and `issue_jump` by `issue_kind`.
- **Speed.** Exploration on `web_vital`, rows `metric_name`, values average `vital_value` and event count by `metric_rating`; filter `page_type` and device category.

Counts by user and by session tell different stories: fix one denominator per question. "Open in editor" with Ctrl/⌘-click counts as `example_open` and again as `shared_link_open` in the new tab. Standard reports and new custom dimensions take up to a day to fill; DebugView and the `/g/collect` request in DevTools are immediate.
