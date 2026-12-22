import { describe, expect, it } from "vitest";
import { renderToString } from "preact-render-to-string";
import { readFileSync } from "node:fs";
import { analyze } from "../src/validate";
import { MenuGroups, Preview } from "../src/Preview";
import { hsvToRgb, parseHex, rgbToHsv, toHex } from "../src/color";
import { readFragment, shareHash } from "../src/share";

const text = (content = "x") => ({ type: 10, content });
const v2 = (...components: unknown[]) => ({ flags: 32768, components });
const modal = (...components: unknown[]) => ({ type: 9, data: { custom_id: "m", title: "Team setup", components } });
const picker = (extra: object = {}) => ({ type: 18, label: "Accent color", component: { type: 28, custom_id: "accent", ...extra } });
const menu = (...items: unknown[]) => ({ type: 25, groups: [{ components: items }] });
const item = (extra: object = {}) => ({ type: 26, label: "Kick", custom_id: "kick", ...extra });
const row = (...components: unknown[]) => ({ type: 1, components });
const thumb = (size?: unknown) => ({ type: 9, components: [text()], accessory: { type: 11, media: { url: "https://e.com/a.png" }, ...(size === undefined ? {} : { size }) } });

const ok = (payload: unknown) => {
  const a = analyze(JSON.stringify(payload));
  if (a.kind !== "ok") throw new Error(JSON.stringify(a));
  return a;
};
const warnings = (payload: unknown) => ok(payload).warnings.map((w) => w.message);
const errors = (payload: unknown) => {
  const a = analyze(JSON.stringify(payload));
  return a.kind === "structure" ? a.errors.map((e) => e.message) : [];
};
const render = (payload: unknown, inspect = false) => {
  const a = ok(payload);
  return renderToString(<Preview message={a.message} rootPath={a.rootPath} inspect={inspect} onInspect={() => {}} onInteract={() => {}} />);
};

describe("Collapsible (24)", () => {
  const coll = (...items: unknown[]) => ({ type: 24, items });
  const payload = v2(coll({ label: "New **content**", description: "Heroes", expanded: true, components: [text("shown")] }, { label: "Fixes", components: [text("folded")] }));

  it("shows only the components of expanded items, and keeps the label as plain text", () => {
    const html = render(payload);
    expect(html).toContain("shown");
    expect(html).not.toContain("folded");
    expect(html).toContain("New **content**");
    expect(html).toContain("Heroes");
    expect(html.match(/aria-expanded="(true|false)"/g)).toEqual(['aria-expanded="true"', 'aria-expanded="false"']);
  });
  it("opens every item in inspect mode", () => {
    expect(render(payload, true)).toContain("folded");
  });
  it("counts itself and nested components, but not its items", () => {
    expect(warnings(payload)).toEqual([]);
    expect(ok(payload).stats).toMatchObject({ components: 3, textLength: 11 });
  });
  it("is allowed in a Container but not in another Collapsible", () => {
    const inner = coll({ label: "a", components: [text()] });
    expect(warnings(v2({ type: 17, components: [inner] }))).toEqual([]);
    expect(warnings(v2(coll({ label: "a", components: [inner] }))).join()).toMatch(/Collapsible cannot be placed inside a Collapsible/);
    expect(warnings(v2(coll({ label: "a", components: [{ type: 17, components: [text()] }] }))).join()).toMatch(/Container cannot be placed inside a Collapsible/);
  });
  it("checks limits and required fields", () => {
    expect(warnings(v2(coll())).join()).toMatch(/1–10 items, found 0/);
    expect(warnings(v2(coll(...Array.from({ length: 11 }, () => ({ label: "a", components: [text()] }))))).join()).toMatch(/found 11/);
    expect(warnings(v2(coll({ components: [text()] }))).join()).toMatch(/requires a "label"/);
    expect(warnings(v2(coll({ label: "x".repeat(101), description: "", expanded: "yes", components: [] })))).toHaveLength(4);
    expect(errors(v2({ type: 24 })).join()).toMatch(/"items" array/);
    expect(errors(v2(coll({ label: "a" }))).join()).toMatch(/"components" array/);
  });
});

describe("Overflow Menu (25) and Menu Action Item (26)", () => {
  it("renders as a closed button in an Action Row and as a Section accessory", () => {
    const payloads = [v2(row({ type: 2, style: 1, label: "Mute", custom_id: "mute" }, menu(item()))), v2({ type: 9, components: [text()], accessory: menu(item()) })];
    for (const p of payloads) {
      expect(warnings(p)).toEqual([]);
      const html = render(p);
      expect(html).toContain('aria-label="More actions"');
      expect(html).not.toContain("Kick");
    }
  });
  it("renders groups, danger, link, description, emoji and disabled items when open", () => {
    const groups: any = [
      { label: "Additional actions", components: [item({ description: "Can rejoin", emoji: { name: "👢" } }), item({ label: "Ban", style: 2, disabled: true })] },
      { components: [{ type: 26, style: 3, label: "History", url: "https://e.com/h" }] },
    ];
    const html = renderToString(<MenuGroups groups={groups} onPick={() => {}} />);
    for (const s of ["Additional actions", "Can rejoin", "👢"]) expect(html).toContain(s);
    expect(html).toMatch(/class="dc-menu-item danger disabled"[^>]*disabled/);
    expect(html).toMatch(/<a [^>]*href="https:\/\/e\.com\/h"/);
  });
  it("never turns a non-http url into a link", () => {
    const html = renderToString(<MenuGroups groups={[{ components: [{ type: 26, style: 3, label: "x", url: "javascript:alert(1)" }] }]} onPick={() => {}} />);
    expect(html).not.toContain("href");
  });
  it("needs the V2 flag even inside a plain Action Row", () => {
    const a = ok({ components: [row(menu(item()))] });
    expect(a.stats.mode).toBe("v2");
    expect(a.warnings[0].message).toMatch(/32768/);
  });
  it("counts the menu and each item toward the total", () => {
    expect(ok(v2(row(menu(item(), item())))).stats.components).toBe(4);
  });
  it("shares the limit of 5 with Buttons and can't join a select menu", () => {
    expect(warnings(v2(row(...Array.from({ length: 6 }, () => menu(item()))))).join()).toMatch(/at most 5 Buttons and Overflow Menus/);
    expect(warnings(v2(row({ type: 5, custom_id: "u" }, menu(item())))).join()).toMatch(/cannot share an Action Row/);
  });
  it("checks limits, required fields and style rules", () => {
    const one = (extra: object) => warnings(v2(row(menu({ type: 26, label: "a", ...extra })))).join();
    expect(warnings(v2(row(menu(...Array.from({ length: 9 }, () => item()))))).join()).toMatch(/at most 8 Menu Action Items across all groups, found 9/);
    expect(warnings(v2(row({ type: 25, groups: [] }))).join()).toMatch(/1–8 groups/);
    expect(one({})).toMatch(/requires a "custom_id"/);
    expect(one({ style: 3 })).toMatch(/requires a "url"/);
    expect(one({ style: 3, url: "https://e.com", custom_id: "a" })).toMatch(/cannot have a "custom_id"/);
    expect(one({ custom_id: "a", url: "https://e.com" })).toMatch(/can have a "url"/);
    expect(one({ custom_id: "a", style: 4 })).toMatch(/style must be/);
    expect(warnings(v2(item())).join()).toMatch(/cannot be placed at the top level/);
    expect(errors(v2(row({ type: 25 }))).join()).toMatch(/"groups" array/);
  });
});

describe("Thumbnail size", () => {
  it("maps each value to its size, and a missing one to Large Responsive", () => {
    const names = ["large-responsive", "large", "medium-responsive", "medium", "small"];
    names.forEach((n, i) => {
      expect(warnings(v2(thumb(i)))).toEqual([]);
      expect(render(v2(thumb(i)))).toContain(`dc-thumb size-${n} `);
    });
    expect(render(v2(thumb()))).toContain("dc-thumb size-large-responsive ");
  });
  it("warns about other values and falls back to the default", () => {
    for (const bad of [5, -1, 1.5, "large", null]) {
      expect(warnings(v2(thumb(bad))).join(), String(bad)).toMatch(/size must be 0/);
      expect(render(v2(thumb(bad)))).toContain("size-large-responsive ");
    }
  });
});

describe("Color Picker (28) in a modal", () => {
  it("renders the dialog with its default color and required mark", () => {
    const p = modal(picker({ default: 5793266 }));
    const a = ok(p);
    expect(a.warnings).toEqual([]);
    expect(a.rootPath).toEqual(["data", "components"]);
    expect(a.stats).toMatchObject({ mode: "modal", components: 1 });
    const html = render(p);
    for (const s of ["Team setup", "Accent color", "#5865F2", "Submit", "dc-label-required"]) expect(html).toContain(s);
    expect(html).not.toContain("dc-color-clear");
  });
  it("treats 0 as black, not as unset", () => {
    expect(render(modal(picker({ default: 0 })))).toContain("#000000");
    expect(render(modal(picker()))).toContain("Select a color");
  });
  it("can be cleared only when optional", () => {
    const html = render(modal(picker({ default: 1, required: false })));
    expect(html).toContain("dc-color-clear");
    expect(html).not.toContain("dc-label-required");
  });
  it("checks its fields and the modal's", () => {
    expect(warnings(modal(picker({ default: 0x1000000 }))).join()).toMatch(/default must be an integer/);
    expect(warnings(modal({ type: 18, label: "x".repeat(46), component: { type: 28 } }))).toHaveLength(2);
    expect(warnings(modal({ type: 28, custom_id: "a" })).join()).toMatch(/cannot be placed at the top level of a modal/);
    expect(warnings(modal(...Array.from({ length: 6 }, () => picker()))).join()).toMatch(/1–5/);
    expect(warnings(modal()).join()).toMatch(/empty/);
    expect(warnings({ type: 9, data: { components: [picker()] } })).toHaveLength(2);
    expect(errors(modal({ type: 18, label: "a" })).join()).toMatch(/requires a "component"/);
    expect(errors({ type: 9, data: {} }).join()).toMatch(/modal requires a "components" array/);
  });
  it("points to the modal format when used in a message", () => {
    expect(warnings(v2(picker())).join()).toMatch(/only work in modals.*"type": 9/);
    expect(render(v2(picker()))).toContain("only works in modals");
  });
  it("shows modal inputs without a preview as raw JSON", () => {
    expect(render(modal({ type: 18, label: "Name", component: { type: 4, custom_id: "n", style: 1 } }))).toContain("isn't previewed in modals yet");
  });
});

describe("color math", () => {
  it("round-trips RGB through HSV", () => {
    for (let n = 0; n <= 0xffffff; n += 0x010307) expect(hsvToRgb(rgbToHsv(n))).toBe(n);
  });
  it("reads and writes hex", () => {
    expect(toHex(0xff)).toBe("#0000FF");
    expect(parseHex("#d19245")).toBe(0xd19245);
    for (const bad of ["", "#fff", "12345g", "#1234567"]) expect(parseHex(bad)).toBeNull();
  });
});

describe("share links", () => {
  // Copied from the production /llms.txt before the new components were added
  const published: Array<{ name: string; p3: string; payload: unknown }> = JSON.parse(readFileSync(new URL("./fixtures/published-links.json", import.meta.url), "utf8"));
  it("opens every link published before this change without new issues, and writes the same link again", () => {
    expect(published).toHaveLength(10);
    for (const { name, p3, payload } of published) {
      const opened = readFragment("#p3=" + p3);
      expect(JSON.parse(opened!), name).toEqual(payload);
      expect(warnings(payload), name).toEqual([]);
      expect(shareHash(opened!), name).toBe("#p3=" + p3);
    }
  });
  it("carries the new components", () => {
    for (const p of [v2({ type: 24, items: [{ label: "a", components: [thumb(4)] }] }, row(menu(item()))), modal(picker({ default: 0 }))]) {
      expect(JSON.parse(readFragment(shareHash(JSON.stringify(p)))!)).toEqual(p);
    }
  });
});
