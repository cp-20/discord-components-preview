// End-to-end check of the main flows against a running site (local preview or production).
// Usage: node scripts/smoke.mjs [baseUrl]
import { chromium } from "playwright";
import zlib from "node:zlib";

const base = (process.argv[2] ?? "http://localhost:4173").replace(/\/$/, "");
let failed = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`);
  if (!ok) failed++;
};

// Agent docs, read the way an agent would
const llms = await (await fetch(base + "/llms.txt")).text();
const dictionary = Buffer.from(await (await fetch(base + "/p3-dictionary.txt")).arrayBuffer());
check("llms.txt points to the link encoding in the source", llms.includes("/blob/main/src/share.ts") && !/deflate/i.test(llms));

const payload = { content: "smoke <:check:921544057312915498>", embeds: [{ title: "Smoke test", color: 5793266, fields: [{ name: "a", value: "1", inline: true }] }] };
const agentLink = base + "/#p3=" + zlib.deflateRawSync(Buffer.from(JSON.stringify(payload)), { level: 9, dictionary }).toString("base64url");

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] });
ctx.setDefaultTimeout(8000);
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
const editorText = () => page.evaluate(() => document.querySelector(".cm-content")?.cmView?.view?.state.doc.toString() ?? document.querySelector(".cm-content")?.textContent ?? "");

// 1. A link built the way src/share.ts describes opens in the editor
await page.goto(agentLink);
await page.waitForSelector(".dc-embed");
check("agent-built link renders content and embed", (await page.locator(".dc-embed-title").textContent()) === "Smoke test");

// 2. Presets
await page.getByRole("button", { name: "Examples" }).click();
await page.getByRole("menuitem", { name: /Rich embed/ }).click();
await page.waitForTimeout(300);
check("preset loads: rich embed with fields and footer", (await page.locator(".dc-embed-field").count()) === 4 && (await page.locator(".dc-embed-footer").count()) === 1);
await page.waitForTimeout(400);
check("address bar carries #p3=", /#p3=[A-Za-z0-9_-]+$/.test(page.url()));

// 3. Share link round trip
await page.getByRole("button", { name: /Copy link/ }).click();
const copied = await page.evaluate(() => navigator.clipboard.readText());
const before = await editorText();
const p3 = await ctx.newPage();
await p3.goto(copied);
await p3.waitForSelector(".dc-embed");
const after = await p3.evaluate(() => document.querySelector(".cm-content")?.textContent ?? "");
check("copied link reopens the same payload", copied.includes("#p3=") && after.replace(/\s/g, "") === before.replace(/\s/g, ""), `${copied.length} chars`);
await p3.close();

// 4. Gallery -> editor
await page.goto(base + "/gallery");
await page.waitForSelector(".example");
const cards = await page.locator(".example").count();
const emojiCard = page.locator(".example", { hasText: "Custom emoji" });
await emojiCard.getByRole("link", { name: "Open in editor" }).click();
await page.waitForSelector(".editor-host .cm-content");
await page.waitForTimeout(1500);
check("gallery shows every example", cards >= 10, `${cards} cards`);
check("gallery 'Open in editor' lands on /#p3=", new URL(page.url()).pathname === "/" && page.url().includes("#p3="));
check("editor holds the gallery payload", (await editorText()).includes("catvibe"));
const loaded = await page.$$eval(".dc-emoji, .dc-btn-emoji", (els) => els.filter((e) => e.tagName === "IMG" && e.complete && e.naturalWidth > 0).length);
const chips = await page.locator(".dc-emoji-chip").count();
check("custom emoji load from the CDN", loaded >= 5, `${loaded} images`);
check("missing emoji falls back to a code chip", chips >= 2, `${chips} chips`);

// 4b. A menu inside a gallery card isn't cut off by the card
await page.goto(base + "/gallery");
await page.locator(".example", { hasText: "Patch notes" }).getByRole("button", { name: "More actions" }).click();
const last = page.getByRole("menuitem", { name: "Full changelog" });
await last.scrollIntoViewIfNeeded();
check("gallery card doesn't clip an open menu", await last.evaluate((el) => {
  const r = el.getBoundingClientRect();
  return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
}));
await page.goto(agentLink);

// 5. Select menu opens
await page.getByRole("button", { name: "Examples" }).click();
await page.getByRole("menuitem", { name: /Select menus/ }).click();
await page.locator(".dc-select", { hasText: "Deploys" }).click();
check("string select opens its options", (await page.locator(".dc-opt").count()) === 3);

// 5b. Collapsible, Overflow Menu, Thumbnail sizes and the Color Picker modal
const example = async (name) => {
  await page.getByRole("button", { name: "Examples" }).click();
  await page.getByRole("menuitem", { name }).click();
};
await example(/Patch notes/);
const folded = page.locator(".dc-coll-head", { hasText: "Fixes" });
await folded.click();
check("collapsible item opens next to the expanded one", (await page.locator(".dc-coll-body").count()) === 2);
await folded.click();
check("collapsible item closes again", (await page.locator(".dc-coll-body").count()) === 1);
const more = page.getByRole("button", { name: "More actions" });
await more.click();
check("overflow menu lists its items", (await page.locator(".dc-menu-item").count()) === 4);
await page.keyboard.press("Escape");
await page.waitForTimeout(50);
check("Escape closes the overflow menu", (await page.locator(".dc-overflow-menu").count()) === 0);
await more.click();
await page.getByRole("menuitem", { name: "Report a bug" }).click();
check("overflow menu item reports its custom_id", await page.locator(".toast", { hasText: "patch:bug" }).isVisible());

await example(/Thumbnail sizes/);
const widths = () => page.$$eval(".dc-thumb", (els) => els.map((e) => e.getBoundingClientRect().width).join());
check("thumbnail sizes", (await widths()) === "85,85,60,60,40", await widths());
await page.setViewportSize({ width: 390, height: 844 });
check("responsive thumbnails shrink on a phone", (await widths()) === "60,85,40,60,40", await widths());
await page.setViewportSize({ width: 1440, height: 900 });

await example(/Color Picker modal/);
const banner = page.getByRole("button", { name: /^Banner color/ });
await banner.click();
await page.getByLabel("Hex color").fill("#d19245");
check("typed hex sets the color", (await banner.innerText()).includes("#D19245"));
const box = await page.locator(".dc-color-area").boundingBox();
await page.mouse.click(box.x + box.width - 1, box.y + 1);
// One pixel inside the corner, so each channel may be a step or two off the pure hue
check("picking near the top right corner gives a saturated, bright color", /#F[C-F][0-9A-F]{2}0[0-3]/.test(await banner.innerText()), await banner.innerText());
await page.keyboard.press("Escape");
await page.getByRole("button", { name: "Clear Banner color" }).click();
check("an optional color can be cleared", (await banner.innerText()).includes("Select a color"));

// 6. Docs
await page.goto(base + "/docs");
await page.waitForSelector("#links");
check("docs point agents to /llms.txt", (await page.locator('.doc-toc a[href="/llms.txt"]').count()) === 1);
check("docs leave the link encoding to the source", !(await page.locator(".doc-body").innerText()).includes("deflate"));

// 7. Retired links are rejected with a notice
await page.goto(base + "/#p=" + zlib.deflateRawSync(Buffer.from('{"content":"x"}')).toString("base64url"));
check("retired #p= link shows a notice", await page.locator(".toast", { hasText: "retired" }).isVisible());
await page.goto(base + "/");
await page.goto(base + "/#p2=" + zlib.deflateRawSync(Buffer.from('{"content":"x"}')).toString("base64url"));
await page.reload();
check("retired #p2= link shows a notice", await page.locator(".toast", { hasText: "retired" }).isVisible());

check("no page errors", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
