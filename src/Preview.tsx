import { useId, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import { formatTimestamp, isJumbo, parseInline, parseMarkdown, type Block, type Inline } from "./markdown";
import { ComponentType as T, MODAL_ONLY, MessageFlags, componentNames, thumbnailSizes, type Component, type Embed, type Message, type Path } from "./types";
import { embedView } from "./embed";
import { emojiCode, emojiFromObject, emojiUrl, type CustomEmoji } from "./emoji";
import { Icon } from "./icons";
import { ColorPicker } from "./ColorPicker";
import { usePopover } from "./popover";
import { SITE } from "./presets";

export interface PreviewProps {
  message: Message;
  rootPath: Path;
  inspect: boolean;
  onInspect: (path: Path) => void;
  onInteract: (text: string) => void;
}

/** Serve our own sample images from the current origin so local dev and previews work offline */
export function mediaSrc(url: string): string {
  if (typeof location !== "undefined" && url.startsWith(SITE + "/")) return url.slice(SITE.length);
  return url;
}

const BOT_NAME = "Preview Bot";
const defaultAvatar = `${SITE}/samples/avatar.png`;

const hex = (n: number) => "#" + n.toString(16).padStart(6, "0");

export function Preview(props: PreviewProps) {
  return props.message.modal ? <ModalPreview {...props} /> : <MessagePreview {...props} />;
}

function MessagePreview({ message, rootPath: root, inspect, onInspect, onInteract }: PreviewProps) {
  const now = new Date();
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(now);
  const ctx: Ctx = { inspect, onInspect, onInteract };
  const flags = typeof message.flags === "number" ? message.flags : 0;
  const v2 = (flags & MessageFlags.IsComponentsV2) !== 0;
  // With IS_COMPONENTS_V2 Discord only accepts components; the validator warns about the rest
  const content = !v2 && typeof message.content === "string" && message.content.trim() ? message.content : "";
  const embeds = !v2 && !(flags & MessageFlags.SuppressEmbeds) && Array.isArray(message.embeds) ? message.embeds : [];
  return (
    <div class={`dc-msg${flags & MessageFlags.Ephemeral ? " is-ephemeral" : ""}`}>
      <img class="dc-avatar" src={mediaSrc(message.avatar_url || defaultAvatar)} alt="" width={40} height={40} />
      <div class="dc-body">
        <div class="dc-header">
          <span class="dc-name">{message.username || BOT_NAME}</span>
          <span class="dc-tag">APP</span>
          <time class="dc-time">Today at {time}</time>
        </div>
        {content && (
          <Pick ctx={ctx} path={["content"]} label="content">
            <Markdown source={content} jumbo />
          </Pick>
        )}
        {embeds.length > 0 && (
          <div class="dc-embeds">
            {embeds.map((e, i) => (
              <Pick key={i} ctx={ctx} path={["embeds", i]} label={`Embed · ${i}`}>
                <EmbedCard e={e} />
              </Pick>
            ))}
          </div>
        )}
        {message.components.length > 0 && (
          <div class="dc-stack">{message.components.map((c, i) => renderComponent(c, [...root, i], ctx))}</div>
        )}
        {flags & MessageFlags.Ephemeral ? (
          <div class="dc-ephemeral">
            <Icon name="eye" size={16} />
            Only you can see this · <span class="dc-ephemeral-link">Dismiss message</span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** The dialog a modal response opens */
function ModalPreview({ message, rootPath: root, inspect, onInspect, onInteract }: PreviewProps) {
  const ctx: Ctx = { inspect, onInspect, onInteract, modal: true };
  const submit = () => onInteract(`modal submit · custom_id ${message.modal?.custom_id ?? "—"}`);
  return (
    <div class="dc-modal-stage">
      <section class="dc-modal" aria-label={message.modal?.title}>
        <header class="dc-modal-head">
          <img src={mediaSrc(defaultAvatar)} alt="" width={24} height={24} />
          <h2>{message.modal?.title}</h2>
          <Icon name="close" size={20} class="dc-modal-close" />
        </header>
        <p class="dc-modal-notice">
          <Icon name="alert" size={16} />
          <span>
            This form will be submitted to <strong>{BOT_NAME}</strong>. Do not share passwords or other sensitive information.
          </span>
        </p>
        {message.components.map((c, i) => renderComponent(c, [...root, i], ctx))}
        <footer class="dc-modal-actions">
          <button type="button" class="dc-btn secondary" onClick={() => onInteract("modal closed · nothing is sent")}>
            Cancel
          </button>
          <button type="button" class="dc-btn primary" onClick={submit}>
            Submit
          </button>
        </footer>
      </section>
    </div>
  );
}

interface Ctx {
  inspect: boolean;
  /** Inside a modal, where Labels and Color Pickers are allowed */
  modal?: boolean;
  onInspect: (path: Path) => void;
  onInteract: (text: string) => void;
}

/** Wraps a component so it can be picked in inspect mode */
function Pick({ ctx, path, label, children }: { ctx: Ctx; path: Path; label: string; children: ComponentChildren }) {
  if (!ctx.inspect) return <>{children}</>;
  return (
    <div
      class="dc-pick"
      data-label={label}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        ctx.onInspect(path);
      }}
    >
      {children}
    </div>
  );
}

function renderComponent(c: Component, path: Path, ctx: Ctx): ComponentChildren {
  const key = path.join(".");
  const body = (() => {
    switch (c.type) {
      case T.TextDisplay:
        return <TextDisplay content={c.content} />;
      case T.Container:
        return (
          <div
            class={`dc-container${c.accent_color != null ? " has-accent" : ""}${c.spoiler ? " is-spoiler" : ""}`}
            style={c.accent_color != null ? { "--accent": hex(Number(c.accent_color) & 0xffffff) } : undefined}
          >
            {c.components.map((child: Component, i: number) => renderComponent(child, [...path, "components", i], ctx))}
          </div>
        );
      case T.Section:
        return (
          <div class={`dc-section accessory-${c.accessory?.type === T.Thumbnail ? "thumb" : "button"}`}>
            <div class="dc-section-text">
              {(c.components ?? []).map((child: Component, i: number) => renderComponent(child, [...path, "components", i], ctx))}
            </div>
            <div class="dc-section-accessory">{renderComponent(c.accessory, [...path, "accessory"], ctx)}</div>
          </div>
        );
      case T.Thumbnail:
        return <Media url={c.media.url} alt={c.description} spoiler={c.spoiler} class={`dc-thumb size-${thumbnailSizes[c.size] ?? thumbnailSizes[0]}`} />;
      case T.MediaGallery:
        return <Gallery items={c.items} />;
      case T.Separator:
        return <div class={`dc-sep spacing-${c.spacing === 2 ? 2 : 1}${c.divider === false ? "" : " divider"}`} role="separator" />;
      case T.ActionRow:
        return (
          <div class="dc-row">
            {c.components.map((child: Component, i: number) => renderComponent(child, [...path, "components", i], ctx))}
          </div>
        );
      case T.Button:
        return <Button c={c} ctx={ctx} />;
      case T.StringSelect:
      case T.UserSelect:
      case T.RoleSelect:
      case T.MentionableSelect:
      case T.ChannelSelect:
        return <Select c={c} ctx={ctx} />;
      case T.Collapsible:
        return (
          <div class="dc-collapsible">
            {c.items.map((item: CollapsibleItemData, i: number) => (
              // Remounts when the payload's `expanded` changes, so edits in the JSON show up
              <CollapsibleItem key={`${i}:${item.expanded === true}`} item={item} path={[...path, "items", i]} ctx={ctx} />
            ))}
          </div>
        );
      case T.OverflowMenu:
        return <OverflowMenu c={c} ctx={ctx} />;
      case T.Label:
        return ctx.modal ? <Label c={c} path={path} ctx={ctx} /> : <Unknown c={c} />;
      case T.File:
        return <FileCard url={c.file.url} spoiler={c.spoiler} />;
      default:
        return <Unknown c={c} modal={ctx.modal} />;
    }
  })();
  return (
    <Pick key={key} ctx={ctx} path={path} label={`${componentNames[c.type] ?? "Unknown"} · ${c.type}`}>
      {body}
    </Pick>
  );
}

// ---------- Text Display ----------

export function TextDisplay({ content }: { content: string }) {
  return <Markdown source={content} />;
}

/** Discord markdown. `jumbo` enlarges emoji-only text like message content does in the client */
export function Markdown({ source, jumbo, class: cls }: { source: string; jumbo?: boolean; class?: string }) {
  const blocks = parseMarkdown(source);
  return <div class={`dc-md${jumbo && isJumbo(blocks) ? " is-jumbo" : ""}${cls ? " " + cls : ""}`}>{blocks.map((b, i) => renderBlock(b, i))}</div>;
}

/** Inline-only markdown, for embed titles and field names */
function InlineMd({ source }: { source: string }) {
  return <>{renderInline(parseInline(source))}</>;
}

function renderBlock(b: Block, key: number): ComponentChildren {
  switch (b.t) {
    case "p":
      return <p key={key}>{renderInline(b.c)}</p>;
    case "h": {
      const H = `h${b.level}` as "h1";
      return <H key={key}>{renderInline(b.c)}</H>;
    }
    case "sub":
      return (
        <small key={key} class="dc-sub">
          {renderInline(b.c)}
        </small>
      );
    case "quote":
      return (
        <blockquote key={key}>
          <div>{b.c.map(renderBlock)}</div>
        </blockquote>
      );
    case "list": {
      const L = b.ordered ? "ol" : "ul";
      return (
        <L key={key} start={b.ordered ? b.start : undefined}>
          {b.items.map((item, i) => (
            <li key={i}>{item.map(renderBlock)}</li>
          ))}
        </L>
      );
    }
    case "pre":
      return (
        <pre key={key}>
          <code>{b.v}</code>
        </pre>
      );
  }
}

function renderInline(nodes: Inline[]): ComponentChildren {
  return nodes.map((n, i) => {
    switch (n.t) {
      case "text":
        return n.v;
      case "b":
        return <strong key={i}>{renderInline(n.c)}</strong>;
      case "i":
        return <em key={i}>{renderInline(n.c)}</em>;
      case "u":
        return <u key={i}>{renderInline(n.c)}</u>;
      case "s":
        return <s key={i}>{renderInline(n.c)}</s>;
      case "spoiler":
        return <Spoiler key={i}>{renderInline(n.c)}</Spoiler>;
      case "code":
        return <code key={i}>{n.v}</code>;
      case "link":
        return (
          <a key={i} href={n.href} target="_blank" rel="noopener noreferrer">
            {renderInline(n.c)}
          </a>
        );
      case "mention": {
        const label =
          n.kind === "user" ? "@user" : n.kind === "role" ? "@role" : n.kind === "channel" ? "#channel" : n.kind === "command" ? `/${n.id}` : `@${n.kind}`;
        return (
          <span key={i} class="dc-mention" title={n.id ? `${n.kind} ${n.id}` : undefined}>
            {label}
          </span>
        );
      }
      case "emoji":
        return <EmojiImg key={i} emoji={n} class="dc-emoji" />;
      case "time":
        return (
          <span key={i} class="dc-time-inline" title={new Date(n.ts * 1000).toString()}>
            {formatTimestamp(n.ts, n.style)}
          </span>
        );
    }
  });
}

function Spoiler({ children }: { children: ComponentChildren }) {
  const [open, setOpen] = useState(false);
  return (
    <span class={`dc-spoiler${open ? " open" : ""}`} onClick={() => setOpen(true)} role="button" tabIndex={0}>
      <span>{children}</span>
    </span>
  );
}

// ---------- custom emoji ----------

/** CDN image; when it fails (unknown id, deleted emoji) the raw code is shown as a chip instead */
function EmojiImg({ emoji, class: cls }: { emoji: CustomEmoji; class: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const code = emojiCode(emoji);
  if (failed === code) {
    return (
      <span class="dc-emoji-chip" title={`Couldn't load ${code} from the Discord CDN`}>
        {code}
      </span>
    );
  }
  return <img class={cls} src={emojiUrl(emoji)} alt={`:${emoji.name}:`} title={`:${emoji.name}:`} draggable={false} onError={() => setFailed(code)} />;
}

// ---------- embeds ----------

function MaybeLink({ href, class: cls, children }: { href?: string; class: string; children: ComponentChildren }) {
  return href && /^https?:\/\//.test(href) ? (
    <a class={`${cls} is-link`} href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ) : (
    <span class={cls}>{children}</span>
  );
}

function EmbedImage({ url, class: cls }: { url: string; class: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === url || !/^(https?:|\/)/.test(url)) {
    return (
      <div class={`${cls} dc-media-broken`} title={url}>
        <Icon name="image" size={20} />
        <span>{url.startsWith("attachment://") ? url.slice(13) : "Can't load"}</span>
      </div>
    );
  }
  return <img class={cls} src={mediaSrc(url)} alt="" loading="lazy" onError={() => setFailed(url)} />;
}

export function EmbedCard({ e }: { e: Embed }) {
  const v = embedView(e);
  return (
    <article class={`dc-embed${v.thumbnail ? " has-thumb" : ""}`} style={v.color ? { "--embed-color": v.color } : undefined}>
      <div class="dc-embed-grid">
        {v.author && (
          <div class="dc-embed-author">
            {v.author.iconUrl && <img class="dc-embed-author-icon" src={mediaSrc(v.author.iconUrl)} alt="" />}
            <MaybeLink href={v.author.url} class="dc-embed-author-name">
              {v.author.name}
            </MaybeLink>
          </div>
        )}
        {v.title && (
          <MaybeLink href={v.url} class="dc-embed-title">
            <InlineMd source={v.title} />
          </MaybeLink>
        )}
        {v.description && <Markdown source={v.description} class="dc-embed-desc" />}
        {v.fieldRows.length > 0 && (
          <div class="dc-embed-fields">
            {v.fieldRows.flat().map((f) => (
              <div key={f.index} class="dc-embed-field" style={{ gridColumn: f.column }}>
                <div class="dc-embed-field-name">
                  <InlineMd source={f.name} />
                </div>
                <Markdown source={f.value} class="dc-embed-field-value" />
              </div>
            ))}
          </div>
        )}
        {v.image && <EmbedImage url={v.image} class="dc-embed-image" />}
        {v.thumbnail && <EmbedImage url={v.thumbnail} class="dc-embed-thumb" />}
        {v.footer && (
          <div class="dc-embed-footer">
            {v.footer.iconUrl && <img class="dc-embed-footer-icon" src={mediaSrc(v.footer.iconUrl)} alt="" />}
            <span>
              {v.footer.text}
              {v.footer.text && v.footer.time && <span class="dc-embed-dot">•</span>}
              {v.footer.time}
            </span>
          </div>
        )}
      </div>
    </article>
  );
}

// ---------- media ----------

function Media({ url, alt, spoiler, class: cls }: { url: string; alt?: string; spoiler?: boolean; class: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const hidden = spoiler && !revealed;
  return (
    <div class={`${cls} dc-media${hidden ? " is-hidden" : ""}`} onClick={() => setRevealed(true)}>
      {failed === url || !/^(https?:|attachment:|\/)/.test(url) ? (
        <div class="dc-media-broken" title={url}>
          <Icon name="image" size={20} />
          <span>{url.startsWith("attachment://") ? url.slice(13) : "Can't load"}</span>
        </div>
      ) : (
        <img src={mediaSrc(url)} alt={alt ?? ""} loading="lazy" onError={() => setFailed(url)} />
      )}
      {hidden && <span class="dc-spoiler-pill">SPOILER</span>}
    </div>
  );
}

function Gallery({ items }: { items: Array<{ media: { url: string }; description?: string; spoiler?: boolean }> }) {
  const shown = items.slice(0, 10);
  return (
    <div class={`dc-gallery n${shown.length}`}>
      {shown.map((item, i) => (
        <Media key={i} url={item.media.url} alt={item.description} spoiler={item.spoiler} class={`dc-gallery-item i${i}`} />
      ))}
    </div>
  );
}

function FileCard({ url, spoiler }: { url: string; spoiler?: boolean }) {
  const name = url.replace(/^attachment:\/\//, "").split("/").pop() || "file";
  return (
    <div class={`dc-file${spoiler ? " is-spoiler" : ""}`}>
      <Icon name="file" size={28} class="dc-file-icon" />
      <div class="dc-file-meta">
        <span class="dc-file-name">{name}</span>
        <span class="dc-file-size">Attachment</span>
      </div>
      <Icon name="download" size={20} class="dc-file-dl" />
    </div>
  );
}

// ---------- interactive ----------

const styleNames: Record<number, string> = { 1: "primary", 2: "secondary", 3: "success", 4: "danger", 5: "link", 6: "premium" };

function ButtonEmoji({ emoji, class: cls = "dc-btn-emoji" }: { emoji: unknown; class?: string }) {
  const e = emojiFromObject(emoji);
  if (!e) return null;
  if ("unicode" in e) return <span class={cls}>{e.unicode}</span>;
  return <EmojiImg emoji={e} class={cls} />;
}

function Button({ c, ctx }: { c: Component; ctx: Ctx }) {
  const style = styleNames[c.style] ?? "secondary";
  const content = (
    <>
      <ButtonEmoji emoji={c.emoji} />
      {c.style === 6 && !c.label ? <span>Premium</span> : c.label && <span class="dc-btn-label">{c.label}</span>}
      {c.style === 5 && <Icon name="external" size={16} class="dc-btn-ext" />}
    </>
  );
  const cls = `dc-btn ${style}${c.disabled ? " disabled" : ""}`;
  if (c.style === 5 && !c.disabled && typeof c.url === "string" && /^https?:\/\//.test(c.url)) {
    return (
      <a class={cls} href={c.url} target="_blank" rel="noopener noreferrer" title={c.url}>
        {content}
      </a>
    );
  }
  return (
    <button
      type="button"
      class={cls}
      disabled={c.disabled}
      onClick={() => ctx.onInteract(c.style === 6 ? `sku_id ${c.sku_id ?? "—"}` : `custom_id ${c.custom_id ?? "—"}`)}
    >
      {content}
    </button>
  );
}

const selectPlaceholder: Record<number, string> = {
  3: "Make a selection",
  5: "Select a user",
  6: "Select a role",
  7: "Select a user or role",
  8: "Select a channel",
};

interface SelectOption {
  label?: string;
  value?: string;
  description?: string;
  emoji?: unknown;
  default?: boolean;
}

function Select({ c, ctx }: { c: Component; ctx: Ctx }) {
  const [open, setOpen] = useState(false);
  const options: SelectOption[] = c.type === T.StringSelect && Array.isArray(c.options) ? c.options.filter((o: unknown) => o && typeof o === "object") : [];
  const chosen = options.filter((o) => o.default);
  const canOpen = !c.disabled && options.length > 0;
  return (
    <div class={`dc-select-wrap${open ? " open" : ""}`}>
      <button
        type="button"
        class={`dc-select${c.disabled ? " disabled" : ""}`}
        aria-expanded={canOpen ? open : undefined}
        disabled={c.disabled}
        onClick={() => (canOpen ? setOpen(!open) : ctx.onInteract(`custom_id ${c.custom_id ?? "—"}`))}
      >
        {chosen.length ? (
          <span class="dc-select-value">
            {chosen.map((o, i) => (
              <span key={i} class="dc-select-chosen">
                <ButtonEmoji emoji={o.emoji} class="dc-opt-emoji" />
                {o.label}
              </span>
            ))}
          </span>
        ) : (
          <span class="dc-select-placeholder">{c.placeholder ?? selectPlaceholder[c.type]}</span>
        )}
        <Icon name="chevronSelect" size={20} class="dc-select-chev" />
      </button>
      {open && (
        <div class="dc-select-menu" role="listbox">
          {options.map((o, i) => (
            <button
              key={i}
              type="button"
              role="option"
              aria-selected={!!o.default}
              class="dc-opt"
              onClick={() => {
                setOpen(false);
                ctx.onInteract(`custom_id ${c.custom_id ?? "—"} · value ${o.value ?? "—"}`);
              }}
            >
              <ButtonEmoji emoji={o.emoji} class="dc-opt-emoji" />
              <span class="dc-opt-text">
                <span class="dc-opt-label">{o.label}</span>
                {o.description && <span class="dc-opt-desc">{o.description}</span>}
              </span>
              {o.default && <Icon name="check" size={16} class="dc-opt-check" />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

interface CollapsibleItemData {
  label?: string;
  description?: string;
  expanded?: boolean;
  components: Component[];
}

function CollapsibleItem({ item, path, ctx }: { item: CollapsibleItemData; path: Path; ctx: Ctx }) {
  const [open, setOpen] = useState(item.expanded === true);
  const id = useId();
  // Inspect mode opens every item so its components can be picked
  const shown = open || ctx.inspect;
  return (
    <div class="dc-coll-item">
      <button type="button" class="dc-coll-head" aria-expanded={shown} aria-controls={id} onClick={() => setOpen(!open)}>
        <span class="dc-coll-text">
          <span class="dc-coll-label">{item.label}</span>
          {item.description && <span class="dc-coll-desc">{item.description}</span>}
        </span>
        <Icon name="chevronSelect" size={20} class="dc-coll-chev" />
      </button>
      {shown && (
        <div class="dc-coll-body" id={id}>
          {item.components.map((child, i) => renderComponent(child, [...path, "components", i], ctx))}
        </div>
      )}
    </div>
  );
}

function OverflowMenu({ c, ctx }: { c: Component; ctx: Ctx }) {
  const { open, setOpen, wrap, pop, alignEnd } = usePopover();
  return (
    <div class="dc-overflow" ref={wrap}>
      <button type="button" class={`dc-btn secondary dc-overflow-btn${open ? " open" : ""}`} aria-label="More actions" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="more" size={18} />
      </button>
      {open && (
        <div class={`dc-overflow-menu${alignEnd ? " align-end" : ""}`} ref={pop} role="menu">
          <MenuGroups
            groups={c.groups}
            onPick={(item) => {
              setOpen(false);
              if (item.style !== 3) ctx.onInteract(`custom_id ${item.custom_id ?? "—"}`);
            }}
          />
        </div>
      )}
    </div>
  );
}

/** Contents of an open Overflow Menu */
export function MenuGroups({ groups, onPick }: { groups: Array<{ label?: string; components: Component[] }>; onPick: (item: Component) => void }) {
  return (
    <>
      {groups.map((g, i) => (
        <div key={i} class="dc-menu-group" role="group" aria-label={g.label}>
          {g.label && <div class="dc-menu-label">{g.label}</div>}
          {g.components.filter((item) => item.type === T.MenuActionItem).map((item, j) => <MenuItem key={j} item={item} onPick={onPick} />)}
        </div>
      ))}
    </>
  );
}

function MenuItem({ item, onPick }: { item: Component; onPick: (item: Component) => void }) {
  const link = item.style === 3;
  const cls = `dc-menu-item${item.style === 2 ? " danger" : ""}${item.disabled ? " disabled" : ""}`;
  const content = (
    <>
      <ButtonEmoji emoji={item.emoji} class="dc-menu-emoji" />
      <span class="dc-menu-text">
        <span class="dc-menu-name">{item.label}</span>
        {item.description && <span class="dc-menu-desc">{item.description}</span>}
      </span>
      {link && <Icon name="arrowUpRight" size={18} class="dc-menu-ext" />}
    </>
  );
  if (link && !item.disabled && typeof item.url === "string" && /^https?:\/\//.test(item.url)) {
    return (
      <a class={cls} role="menuitem" href={item.url} target="_blank" rel="noopener noreferrer" title={item.url} onClick={() => onPick(item)}>
        {content}
      </a>
    );
  }
  return (
    <button type="button" class={cls} role="menuitem" disabled={item.disabled} onClick={() => onPick(item)}>
      {content}
    </button>
  );
}

// ---------- modal ----------

/** Children that have a `required` field, which defaults to true. A Checkbox has none */
const requirable = (c: Component) => c.type !== T.Checkbox && c.required !== false;

function Label({ c, path, ctx }: { c: Component; path: Path; ctx: Ctx }) {
  const child: Component = c.component;
  return (
    <div class="dc-label">
      <div class="dc-label-name">
        {c.label}
        {requirable(child) && (
          <span class="dc-label-required" title="Required">
            *
          </span>
        )}
      </div>
      {c.description && <div class="dc-label-desc">{c.description}</div>}
      {child.type === T.ColorPicker ? (
        <Pick ctx={ctx} path={[...path, "component"]} label={`Color Picker · ${T.ColorPicker}`}>
          {/* Remounts when the payload's default changes */}
          <ColorPicker key={String(child.default)} c={child} label={c.label} />
        </Pick>
      ) : (
        renderComponent(child, [...path, "component"], ctx)
      )}
    </div>
  );
}

function Unknown({ c, modal }: { c: Component; modal?: boolean }) {
  const label = componentNames[c.type];
  return (
    <div class="dc-unknown">
      <div class="dc-unknown-head">
        <Icon name="alert" size={14} />
        <span>
          {label ? modal && c.type !== T.ColorPicker ? `${label} isn't previewed in modals yet` : !modal && MODAL_ONLY.has(c.type) ? `${label} only works in modals` : `${label} can't be shown here` : "Unknown component"} · <b>type {c.type}</b>
        </span>
      </div>
      <pre>{JSON.stringify(c, null, 2)}</pre>
    </div>
  );
}
