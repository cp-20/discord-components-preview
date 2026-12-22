import { parseTree, findNodeAtLocation, printParseErrorCode, type Node, type ParseError } from "jsonc-parser";
import { ComponentType as T, IS_COMPONENTS_V2, MODAL_CALLBACK, MODAL_ONLY, componentNames, thumbnailSizes, type Component, type Embed, type Issue, type Message, type Path } from "./types";
import { embedTextLength } from "./embed";

export type Analysis =
  | { kind: "syntax"; errors: Issue[] }
  | { kind: "structure"; errors: Issue[]; warnings: Issue[] }
  | { kind: "ok"; message: Message; rootPath: Path; warnings: Issue[]; stats: Stats };

export interface Stats {
  /** "v2" when the message uses Components V2, "classic" for content / embeds / action rows, "modal" for a modal */
  mode: "v2" | "classic" | "modal";
  /** All components including nested ones (V2 limit 40); only the top level in a modal (limit 5) */
  components: number;
  /** Text Display characters (V2 limit 4000) */
  textLength: number;
  /** content characters (limit 2000) */
  contentLength: number;
  /** characters across embeds (limit 6000) */
  embedLength: number;
  embeds: number;
}

const SELECTS = new Set<number>([T.StringSelect, T.UserSelect, T.RoleSelect, T.MentionableSelect, T.ChannelSelect]);
const TOP_LEVEL = new Set<number>([T.ActionRow, T.Section, T.TextDisplay, T.MediaGallery, T.File, T.Separator, T.Container, T.Collapsible]);
const IN_CONTAINER = new Set<number>([T.ActionRow, T.Section, T.TextDisplay, T.MediaGallery, T.File, T.Separator, T.Collapsible]);
const IN_COLLAPSIBLE = new Set<number>([T.ActionRow, T.Section, T.TextDisplay, T.MediaGallery, T.File, T.Separator]);
const IN_MODAL = new Set<number>([T.Label, T.TextDisplay, T.ActionRow]);
const IN_LABEL = new Set<number>([T.TextInput, ...SELECTS, T.FileUpload, T.RadioGroup, T.CheckboxGroup, T.Checkbox, T.ColorPicker]);

const PLACES = {
  top: { allowed: TOP_LEVEL, where: "at the top level" },
  container: { allowed: IN_CONTAINER, where: "inside a Container" },
  collapsible: { allowed: IN_COLLAPSIBLE, where: "inside a Collapsible" },
  modal: { allowed: IN_MODAL, where: "at the top level of a modal" },
};

const MODAL_HINT = 'Open them with { "type": 9, "data": { "custom_id", "title", "components" } }';

const syntaxMessages: Record<string, string> = {
  InvalidSymbol: "Unexpected character",
  InvalidNumberFormat: "Invalid number",
  PropertyNameExpected: "Expected a property name in double quotes",
  ValueExpected: "Expected a value",
  ColonExpected: "Expected ':'",
  CommaExpected: "Expected ',' between items",
  CloseBraceExpected: "Expected '}'",
  CloseBracketExpected: "Expected ']'",
  EndOfFileExpected: "Unexpected trailing content after the JSON",
  InvalidCommentToken: "Comments are not allowed in JSON",
  UnexpectedEndOfComment: "Comments are not allowed in JSON",
  UnexpectedEndOfString: "Unterminated string",
  UnexpectedEndOfNumber: "Unterminated number",
  InvalidUnicode: "Invalid Unicode escape",
  InvalidEscapeCharacter: "Invalid escape character",
  InvalidCharacter: "Invalid character in string",
};

export function lineCol(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let last = -1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      last = i;
    }
  }
  return { line, column: offset - last };
}

export function analyze(text: string): Analysis {
  if (!text.trim()) {
    return { kind: "syntax", errors: [{ message: "Payload is empty", path: [], offset: 0, length: 0, line: 1, column: 1 }] };
  }
  const parseErrors: ParseError[] = [];
  const tree = parseTree(text, parseErrors, { disallowComments: true, allowTrailingComma: false, allowEmptyContent: false });
  // Trailing commas are not reported by parseTree in every position, so JSON.parse has the final word
  if (parseErrors.length || !tree) {
    const errors = parseErrors.slice(0, 5).map((e) => {
      const code = printParseErrorCode(e.error);
      return { message: syntaxMessages[code] ?? code, path: [], offset: e.offset, length: Math.max(e.length, 1), ...lineCol(text, e.offset) };
    });
    return { kind: "syntax", errors };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    const pos = /position (\d+)/.exec(msg);
    const offset = pos ? Number(pos[1]) : 0;
    return { kind: "syntax", errors: [{ message: msg.replace(/^JSON\.parse: /, ""), path: [], offset, length: 1, ...lineCol(text, offset) }] };
  }

  const v = new Validator(tree, text);
  const message = v.root(value);
  const locate = (issues: Issue[]) => issues.map((i) => v.locate(i));
  if (v.errors.length || !message) {
    return { kind: "structure", errors: locate(v.errors), warnings: locate(v.warnings) };
  }
  return { kind: "ok", message, rootPath: message.modal ? ["data", "components"] : Array.isArray(value) ? [] : ["components"], warnings: locate(v.warnings), stats: stats(message, v) };
}

const EMBED_KEYS = ["title", "description", "fields", "author", "footer", "image", "thumbnail", "color", "timestamp"];
const EMBED_CONTENT_KEYS = ["title", "description", "fields", "author", "footer", "image", "thumbnail"];
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/;
const isHttp = (x: unknown) => typeof x === "string" && /^https?:\/\//.test(x);
function stats(m: Message, v: Validator): Stats {
  return {
    mode: m.modal ? "modal" : v.v2 ? "v2" : "classic",
    components: m.modal ? m.components.length : v.count,
    textLength: v.textLength,
    contentLength: typeof m.content === "string" ? m.content.length : 0,
    embedLength: v.embedLength,
    embeds: Array.isArray(m.embeds) ? m.embeds.length : 0,
  };
}

const isObj = (x: unknown): x is Record<string, any> => typeof x === "object" && x !== null && !Array.isArray(x);
const isInt = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x);
const isColor = (x: unknown): x is number => isInt(x) && x >= 0 && x <= 0xffffff;
/** V2 components, or an Overflow Menu, which needs the flag even inside a plain Action Row */
const needsV2 = (c: unknown) =>
  isObj(c) && isInt(c.type) && (c.type !== T.ActionRow || (Array.isArray(c.components) && c.components.some((x) => isObj(x) && x.type === T.OverflowMenu)));
const name = (type: number) => componentNames[type] ?? `type ${type}`;

class Validator {
  errors: Issue[] = [];
  warnings: Issue[] = [];
  count = 0;
  textLength = 0;
  embedLength = 0;
  /** Components V2 message (flag set, or V2 components used) */
  v2 = false;

  constructor(
    private tree: Node,
    private text: string,
  ) {}

  error(path: Path, message: string) {
    this.errors.push({ path, message });
  }
  warn(path: Path, message: string) {
    this.warnings.push({ path, message });
  }

  locate(issue: Issue): Issue {
    // Walk up the path until a node exists (a missing key points at its parent object)
    for (let n = issue.path.length; n >= 0; n--) {
      const node = findNodeAtLocation(this.tree, issue.path.slice(0, n));
      if (node) {
        const target = node.parent?.type === "property" && n === issue.path.length ? node.parent : node;
        // For large containers only highlight the first line
        const length = target.type === "object" || target.type === "array" ? 1 : target.length;
        return { ...issue, offset: target.offset, length, ...lineCol(this.text, target.offset) };
      }
    }
    return issue;
  }

  root(value: unknown): Message | null {
    let message: Message;
    if (Array.isArray(value)) {
      message = { components: value as Component[] };
      this.v2 = value.some(needsV2);
      this.components(value, [], "top");
    } else if (isObj(value) && value.type === MODAL_CALLBACK && isObj(value.data)) {
      return this.modal(value.data);
    } else if (isObj(value)) {
      const hasContent = "content" in value;
      const hasEmbeds = "embeds" in value;
      const hasComponents = "components" in value;
      if (isInt(value.type) && !hasEmbeds && !hasComponents) {
        this.error([], 'Expected a message payload, not a single component. Wrap it in { "flags": 32768, "components": [ ... ] }');
        return null;
      }
      if (!hasContent && !hasEmbeds && !hasComponents) {
        if ("type" in value) {
          this.error([], 'Expected a message payload, not a single component. Wrap it in { "flags": 32768, "components": [ ... ] }');
        } else if (EMBED_KEYS.some((k) => k in value)) {
          this.error([], 'Expected a message payload, not a single embed. Wrap it in { "embeds": [ ... ] }');
        } else {
          this.error([], 'A message payload must include "content", "embeds", or "components"');
        }
        return null;
      }
      if (hasContent && typeof value.content !== "string") {
        this.error(["content"], '"content" must be a string');
        return null;
      }
      if (hasEmbeds && !Array.isArray(value.embeds)) {
        this.error(["embeds"], '"embeds" must be an array of embed objects');
        return null;
      }
      if (hasComponents && !Array.isArray(value.components)) {
        this.error(["components"], '"components" must be an array');
        return null;
      }
      const components: unknown[] = value.components ?? [];
      const flags = isInt(value.flags) ? value.flags : 0;
      const flagged = (flags & IS_COMPONENTS_V2) !== 0;
      const usesV2 = components.some(needsV2);
      this.v2 = flagged || usesV2;
      const content = typeof value.content === "string" ? value.content : "";
      const embeds: unknown[] = value.embeds ?? [];

      if (usesV2 && !flagged) {
        this.warn(value.flags === undefined ? [] : ["flags"], "Set the IS_COMPONENTS_V2 flag (flags: 32768); Discord's API rejects Components V2 without it");
      }
      if (this.v2) {
        if (content) this.warn(["content"], '"content" cannot be used with IS_COMPONENTS_V2 and is ignored. Use a Text Display (type 10) instead');
        if (embeds.length) this.warn(["embeds"], '"embeds" cannot be used with IS_COMPONENTS_V2 and are ignored. Use a Container (type 17) instead');
      } else {
        if (content.length > 2000) this.warn(["content"], `"content" is ${content.length} characters; Discord allows at most 2000`);
        this.embeds(embeds);
        if (!content.trim() && embeds.length === 0 && components.length === 0) this.warn([], "Discord rejects a message with no content, embeds, or components");
      }
      message = { ...(value as Message), components: components as Component[], embeds: embeds as Message["embeds"] };
      if (hasComponents) this.components(components, ["components"], "top");
    } else {
      this.error([], "Expected a message payload object or an array of components");
      return null;
    }
    if (this.v2) {
      if (this.count > 40) this.warn([], `Message has ${this.count} components total; Discord allows at most 40 (including nested components)`);
      if (this.textLength > 4000) this.warn([], `Text Displays total ${this.textLength} characters; Discord allows at most 4000`);
    } else if (message.components.length > 5) {
      this.warn(["components"], `Message has ${message.components.length} Action Rows; Discord allows at most 5 per message`);
    }
    return message;
  }

  modal(data: Record<string, any>): Message | null {
    const path: Path = ["data"];
    if (!Array.isArray(data.components)) {
      this.error([...path, "components"], 'A modal requires a "components" array');
      return null;
    }
    this.boundedText(data, path, "custom_id", 100, "Modal", true);
    this.boundedText(data, path, "title", 45, "Modal", true);
    const n = data.components.length;
    if (n > 5) this.warn([...path, "components"], `Modal has ${n} components; Discord allows 1–5`);
    this.components(data.components, [...path, "components"], "modal");
    return { components: data.components, modal: { custom_id: data.custom_id, title: data.title } };
  }

  /** Warns unless `c[key]` is a string of 1–max characters; a missing optional key is fine */
  private boundedText(c: Record<string, any>, path: Path, key: string, max: number, owner: string, required = false) {
    const v = c[key];
    if (v === undefined) {
      if (required) this.warn(path, `${owner} requires a "${key}"`);
    } else if (typeof v !== "string" || v.length < 1 || v.length > max) {
      this.warn([...path, key], `${owner} ${key} must be a string of 1–${max} characters`);
    }
  }

  private flag(c: Record<string, any>, path: Path, key: string) {
    if (c[key] !== undefined && typeof c[key] !== "boolean") this.warn([...path, key], `${key} must be a boolean (true or false)`);
  }

  embeds(list: unknown[]) {
    if (list.length > 10) this.warn(["embeds"], `Message has ${list.length} embeds; Discord allows at most 10 per message`);
    list.forEach((e, i) => this.embed(e, ["embeds", i]));
    if (this.embedLength > 6000) this.warn(["embeds"], `Embeds total ${this.embedLength} characters; Discord allows at most 6000 across all embeds`);
  }

  embed(e: unknown, path: Path) {
    if (!isObj(e)) {
      this.warn(path, "Each embed must be an object");
      return;
    }
    const limit = (key: string, max: number, p: Path = [...path, key], v: unknown = e[key]) => {
      if (v === undefined) return;
      if (typeof v !== "string") this.warn(p, `${p.slice(path.length).join(".")} must be a string`);
      else if (v.length > max) this.warn(p, `${p.slice(path.length).join(".")} is ${v.length} characters; Discord allows at most ${max}`);
    };
    limit("title", 256);
    limit("description", 4096);
    if (e.url !== undefined && !isHttp(e.url)) this.warn([...path, "url"], "url must start with http:// or https://");
    if (e.color !== undefined && e.color !== null && (!isInt(e.color) || e.color < 0 || e.color > 0xffffff)) {
      this.warn([...path, "color"], "color must be an integer from 0 to 16777215 (0xFFFFFF), for example 5793266 for #5865F2");
    }
    if (e.timestamp !== undefined && (typeof e.timestamp !== "string" || !ISO_DATE.test(e.timestamp) || Number.isNaN(Date.parse(e.timestamp)))) {
      this.warn([...path, "timestamp"], 'timestamp must be an ISO 8601 date string, for example "2026-01-15T09:30:00.000Z"');
    }
    if (e.author !== undefined) {
      if (!isObj(e.author) || typeof e.author.name !== "string" || !e.author.name) this.warn([...path, "author"], 'author requires a non-empty "name" string');
      else limit("name", 256, [...path, "author", "name"], e.author.name);
    }
    if (e.footer !== undefined) {
      if (!isObj(e.footer) || typeof e.footer.text !== "string" || !e.footer.text) this.warn([...path, "footer"], 'footer requires a non-empty "text" string');
      else limit("text", 2048, [...path, "footer", "text"], e.footer.text);
    }
    for (const key of ["image", "thumbnail"]) {
      if (e[key] === undefined) continue;
      if (!isObj(e[key]) || typeof e[key].url !== "string") this.warn([...path, key], `${key} requires { "url": "https://…" }`);
      else if (!isHttp(e[key].url) && !e[key].url.startsWith("attachment://")) this.warn([...path, key, "url"], `${key}.url must start with http://, https://, or attachment://`);
    }
    if (e.fields !== undefined) {
      if (!Array.isArray(e.fields)) this.warn([...path, "fields"], "fields must be an array");
      else {
        if (e.fields.length > 25) this.warn([...path, "fields"], `Embed has ${e.fields.length} fields; Discord allows at most 25 per embed`);
        e.fields.forEach((f: unknown, i: number) => {
          const fp = [...path, "fields", i];
          if (!isObj(f) || typeof f.name !== "string" || typeof f.value !== "string" || !f.name || !f.value) {
            this.warn(fp, 'Each field requires a non-empty "name" and "value"');
            return;
          }
          limit("name", 256, [...fp, "name"], f.name);
          limit("value", 1024, [...fp, "value"], f.value);
          if (f.inline !== undefined && typeof f.inline !== "boolean") this.warn([...fp, "inline"], "inline must be a boolean (true or false)");
        });
      }
    }
    if (!EMBED_CONTENT_KEYS.some((k) => e[k] !== undefined)) this.warn(path, "Discord rejects an empty embed. Add a title, description, fields, author, footer, image, or thumbnail");
    this.embedLength += embedTextLength(e as Embed);
  }

  components(list: unknown, path: Path, place: keyof typeof PLACES) {
    if (!Array.isArray(list)) {
      this.error(path, "Expected an array of components");
      return;
    }
    if (list.length === 0) this.warn(path, "Component array is empty");
    list.forEach((c, i) => {
      const p = [...path, i];
      if (!this.component(c, p)) return;
      const { allowed, where } = PLACES[place];
      if (!componentNames[c.type] || allowed.has(c.type)) return;
      if (place !== "modal" && MODAL_ONLY.has(c.type)) this.warn(p, `${name(c.type)} components only work in modals. ${MODAL_HINT}`);
      else this.warn(p, `${name(c.type)} cannot be placed ${where}`);
    });
  }

  /** Validates shape; returns false when the component can't be rendered at all */
  component(c: unknown, path: Path): c is Component {
    if (!isObj(c)) {
      this.error(path, "Expected a component object");
      return false;
    }
    if (!("type" in c)) {
      this.error(path, 'Missing required "type" field');
      return false;
    }
    if (!isInt(c.type)) {
      this.error([...path, "type"], '"type" must be an integer');
      return false;
    }
    this.count++;
    return this.check(c as Component, path);
  }

  private check(c: Component, path: Path): boolean {
    switch (c.type) {
      case T.TextDisplay:
        return this.textDisplay(c, path);
      case T.Section:
        return this.section(c, path);
      case T.Container:
        return this.container(c, path);
      case T.ActionRow:
        return this.actionRow(c, path);
      case T.Button:
        return this.button(c, path);
      case T.Thumbnail:
        return this.media(c, path);
      case T.MediaGallery:
        return this.gallery(c, path);
      case T.Separator:
        return this.separator(c, path);
      case T.Collapsible:
        return this.collapsible(c, path);
      case T.OverflowMenu:
        return this.overflowMenu(c, path);
      case T.MenuActionItem:
        return this.menuActionItem(c, path);
      case T.Label:
        return this.label(c, path);
      case T.ColorPicker:
        return this.colorPicker(c, path);
      case T.File:
        if (!isObj(c.file) || typeof c.file.url !== "string") {
          this.error([...path, "file"], 'File requires "file": { "url": "attachment://name.ext" }');
          return false;
        }
        if (!c.file.url.startsWith("attachment://")) this.warn([...path, "file", "url"], "File only supports attachment:// URLs");
        return true;
      default:
        if (SELECTS.has(c.type)) return this.select(c, path);
        return true; // unknown types fall back to a raw view
    }
  }

  textDisplay(c: Component, path: Path) {
    if (typeof c.content !== "string") {
      this.error([...path, "content"], 'Text Display requires a string "content"');
      return false;
    }
    if (!c.content.trim()) this.warn([...path, "content"], "Text Display content is empty");
    this.textLength += c.content.length;
    return true;
  }

  section(c: Component, path: Path) {
    let ok = true;
    if (!Array.isArray(c.components)) {
      this.error([...path, "components"], 'Section requires a "components" array with 1–3 Text Displays');
      ok = false;
    } else {
      if (c.components.length < 1 || c.components.length > 3) {
        this.warn([...path, "components"], `Section allows 1–3 Text Displays, found ${c.components.length}`);
      }
      c.components.forEach((child: unknown, i: number) => {
        const p = [...path, "components", i];
        if (!this.component(child, p)) {
          ok = false;
          return;
        }
        if (child.type !== T.TextDisplay) this.warn(p, `Section only accepts Text Displays, found ${name(child.type)}`);
      });
    }
    if (c.accessory === undefined) {
      this.error([...path], 'Section requires an "accessory" (Thumbnail, Button, or Overflow Menu)');
      return false;
    }
    const ap = [...path, "accessory"];
    if (!this.component(c.accessory, ap)) return false;
    if (c.accessory.type !== T.Thumbnail && c.accessory.type !== T.Button && c.accessory.type !== T.OverflowMenu) {
      this.warn(ap, `Section accessory must be a Thumbnail, Button, or Overflow Menu, found ${name(c.accessory.type)}`);
    }
    return ok;
  }

  container(c: Component, path: Path) {
    if (!Array.isArray(c.components)) {
      this.error([...path, "components"], 'Container requires a "components" array');
      return false;
    }
    if (c.accent_color !== undefined && c.accent_color !== null) {
      if (!isColor(c.accent_color)) {
        this.warn([...path, "accent_color"], "accent_color must be an integer from 0 to 16777215 (0xFFFFFF), for example 5793266 for #5865F2");
      }
    }
    const before = this.errors.length;
    this.components(c.components, [...path, "components"], "container");
    return this.errors.length === before;
  }

  actionRow(c: Component, path: Path) {
    if (!Array.isArray(c.components)) {
      this.error([...path, "components"], 'Action Row requires a "components" array');
      return false;
    }
    let ok = true;
    let buttons = 0;
    let selects = 0;
    c.components.forEach((child: unknown, i: number) => {
      const p = [...path, "components", i];
      if (!this.component(child, p)) {
        ok = false;
        return;
      }
      if (child.type === T.Button || child.type === T.OverflowMenu) buttons++;
      else if (SELECTS.has(child.type)) selects++;
      else if (componentNames[child.type]) this.warn(p, `${name(child.type)} cannot be placed in an Action Row`);
    });
    if (buttons > 5) this.warn([...path, "components"], `Action Row allows at most 5 Buttons and Overflow Menus combined, found ${buttons}`);
    if (selects > 1 || (selects && buttons)) this.warn([...path, "components"], "A select menu cannot share an Action Row with other components");
    if (c.components.length === 0) this.warn([...path, "components"], "Action Row requires at least one component");
    return ok;
  }

  button(c: Component, path: Path) {
    if (!isInt(c.style) || c.style < 1 || c.style > 6) {
      this.error([...path, "style"], 'Button requires "style" (1 Primary, 2 Secondary, 3 Success, 4 Danger, 5 Link, or 6 Premium)');
      return false;
    }
    if (c.style === 5) {
      if (typeof c.url !== "string") this.warn([...path], 'Link buttons (style 5) require a "url"');
      if (c.custom_id !== undefined) this.warn([...path, "custom_id"], 'Link buttons cannot have a "custom_id"');
    } else if (c.style === 6) {
      if (!c.sku_id) this.warn([...path], 'Premium buttons (style 6) require a "sku_id"');
    } else {
      if (typeof c.custom_id !== "string") this.warn([...path], 'Buttons with style 1–4 require a "custom_id"');
      if (c.url !== undefined) this.warn([...path, "url"], 'Only Link buttons (style 5) can have a "url"');
    }
    if (c.style !== 6 && !c.label && !c.emoji) this.warn([...path], 'Button requires a "label" or "emoji"');
    if (typeof c.label === "string" && c.label.length > 80) this.warn([...path, "label"], "Button labels are limited to 80 characters");
    return true;
  }

  media(c: Component, path: Path) {
    if (!isObj(c.media) || typeof c.media.url !== "string") {
      this.error([...path, "media"], 'Thumbnail requires "media": { "url": "https://…" }');
      return false;
    }
    if (c.size !== undefined && !(isInt(c.size) && c.size in thumbnailSizes)) {
      this.warn([...path, "size"], "size must be 0 (Large Responsive), 1 (Large), 2 (Medium Responsive), 3 (Medium), or 4 (Small)");
    }
    return true;
  }

  collapsible(c: Component, path: Path) {
    if (!Array.isArray(c.items)) {
      this.error([...path, "items"], 'Collapsible requires an "items" array');
      return false;
    }
    if (c.items.length < 1 || c.items.length > 10) this.warn([...path, "items"], `Collapsible allows 1–10 items, found ${c.items.length}`);
    const before = this.errors.length;
    c.items.forEach((item: unknown, i: number) => {
      const p = [...path, "items", i];
      if (!isObj(item) || !Array.isArray(item.components)) {
        this.error(p, 'Each Collapsible item requires a "label" and a "components" array');
        return;
      }
      this.boundedText(item, p, "label", 100, "Collapsible item", true);
      this.boundedText(item, p, "description", 100, "Collapsible item");
      this.flag(item, p, "expanded");
      this.components(item.components, [...p, "components"], "collapsible");
    });
    return this.errors.length === before;
  }

  overflowMenu(c: Component, path: Path) {
    if (!Array.isArray(c.groups)) {
      this.error([...path, "groups"], 'Overflow Menu requires a "groups" array');
      return false;
    }
    if (c.groups.length < 1 || c.groups.length > 8) this.warn([...path, "groups"], `Overflow Menu allows 1–8 groups, found ${c.groups.length}`);
    const before = this.errors.length;
    let items = 0;
    c.groups.forEach((group: unknown, i: number) => {
      const p = [...path, "groups", i];
      if (!isObj(group) || !Array.isArray(group.components)) {
        this.error(p, 'Each Overflow Menu group requires a "components" array of Menu Action Items');
        return;
      }
      this.boundedText(group, p, "label", 80, "Overflow Menu group");
      if (group.components.length === 0) this.warn([...p, "components"], "Overflow Menu group requires at least one Menu Action Item");
      items += group.components.length;
      group.components.forEach((child: unknown, j: number) => {
        const cp = [...p, "components", j];
        if (this.component(child, cp) && child.type !== T.MenuActionItem) this.warn(cp, `Overflow Menu only accepts Menu Action Items, found ${name(child.type)}`);
      });
    });
    if (items > 8) this.warn([...path, "groups"], `Overflow Menu allows at most 8 Menu Action Items across all groups, found ${items}`);
    return this.errors.length === before;
  }

  menuActionItem(c: Component, path: Path) {
    this.boundedText(c, path, "label", 80, "Menu Action Item", true);
    this.boundedText(c, path, "description", 100, "Menu Action Item");
    this.flag(c, path, "disabled");
    if (c.style !== undefined && c.style !== 1 && c.style !== 2 && c.style !== 3) this.warn([...path, "style"], "Menu Action Item style must be 1 (Default), 2 (Danger), or 3 (Link)");
    if (c.style === 3) {
      this.boundedText(c, path, "url", 512, "Link Menu Action Item (style 3)", true);
      if (c.custom_id !== undefined) this.warn([...path, "custom_id"], 'Link Menu Action Items cannot have a "custom_id"');
    } else {
      this.boundedText(c, path, "custom_id", 100, "Menu Action Item", true);
      if (c.url !== undefined) this.warn([...path, "url"], 'Only Link Menu Action Items (style 3) can have a "url"');
    }
    return true;
  }

  label(c: Component, path: Path) {
    if (typeof c.label !== "string") this.warn(path, 'Label requires a "label" string');
    else if (c.label.length > 45) this.warn([...path, "label"], `Label text is ${c.label.length} characters; Discord allows at most 45`);
    if (typeof c.description === "string" && c.description.length > 100) this.warn([...path, "description"], `Label description is ${c.description.length} characters; Discord allows at most 100`);
    if (c.component === undefined) {
      this.error(path, 'Label requires a "component", such as a Color Picker (type 28)');
      return false;
    }
    const p = [...path, "component"];
    if (!this.component(c.component, p)) return false;
    if (componentNames[c.component.type] && !IN_LABEL.has(c.component.type)) this.warn(p, `${name(c.component.type)} cannot be placed in a Label`);
    return true;
  }

  colorPicker(c: Component, path: Path) {
    this.boundedText(c, path, "custom_id", 100, "Color Picker", true);
    this.flag(c, path, "required");
    if (c.default !== undefined && !isColor(c.default)) this.warn([...path, "default"], "default must be an integer from 0 to 16777215 (0xFFFFFF), for example 5793266 for #5865F2");
    return true;
  }

  gallery(c: Component, path: Path) {
    if (!Array.isArray(c.items)) {
      this.error([...path, "items"], 'Media Gallery requires an "items" array');
      return false;
    }
    if (c.items.length < 1 || c.items.length > 10) this.warn([...path, "items"], `Media Gallery allows 1–10 items, found ${c.items.length}`);
    let ok = true;
    c.items.forEach((item: unknown, i: number) => {
      if (!isObj(item) || !isObj(item.media) || typeof item.media.url !== "string") {
        this.error([...path, "items", i], 'Each Media Gallery item requires "media": { "url": "https://…" }');
        ok = false;
      }
    });
    return ok;
  }

  separator(c: Component, path: Path) {
    if (c.spacing !== undefined && c.spacing !== 1 && c.spacing !== 2) this.warn([...path, "spacing"], "spacing must be 1 (small) or 2 (large)");
    if (c.divider !== undefined && typeof c.divider !== "boolean") this.warn([...path, "divider"], "divider must be a boolean (true or false)");
    return true;
  }

  select(c: Component, path: Path) {
    if (c.type === T.StringSelect && !Array.isArray(c.options)) {
      this.warn([...path], 'String Select requires an "options" array');
    }
    return true;
  }
}

/** Source range of the value at `path`, for jumping from the preview to the editor */
export function locatePath(text: string, path: Path): { offset: number; length: number } | null {
  const tree = parseTree(text);
  if (!tree) return null;
  const node = findNodeAtLocation(tree, path);
  return node ? { offset: node.offset, length: node.length } : null;
}
