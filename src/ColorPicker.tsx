import { useRef, useState } from "preact/hooks";
import { hsvToRgb, parseHex, rgbToHsv, toHex, type Hsv } from "./color";
import { Icon } from "./icons";
import type { Component } from "./types";
import { usePopover } from "./popover";

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const isColor = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 0xffffff;

/** Color Picker (type 28): a hex field that opens a saturation/brightness area, a hue slider and a hex input */
export function ColorPicker({ c, label }: { c: Component; label?: string }) {
  const initial = isColor(c.default) ? c.default : null;
  const [color, setColor] = useState<number | null>(initial);
  // Kept apart from the RGB value, which loses the hue on grays and black
  const [hsv, setHsv] = useState<Hsv>(() => rgbToHsv(initial ?? 0xff0000));
  const [draft, setDraft] = useState<string | null>(null);
  const { open, setOpen, wrap, pop, alignEnd } = usePopover();
  const area = useRef<HTMLDivElement>(null);

  const pick = (next: Hsv) => {
    setHsv(next);
    setColor(hsvToRgb(next));
    setDraft(null);
  };
  const pickAt = (e: PointerEvent) => {
    const r = area.current!.getBoundingClientRect();
    pick({ h: hsv.h, s: clamp01((e.clientX - r.left) / r.width), v: 1 - clamp01((e.clientY - r.top) / r.height) });
  };
  const type = (text: string) => {
    setDraft(text);
    const n = parseHex(text);
    if (n === null) return;
    setColor(n);
    setHsv(rgbToHsv(n));
  };
  const onAreaKey = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.01;
    const move: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    const m = move[e.key];
    if (!m) return;
    e.preventDefault();
    pick({ h: hsv.h, s: clamp01(hsv.s + m[0]), v: clamp01(hsv.v + m[1]) });
  };

  const name = label || "Color";
  const hex = color === null ? "" : toHex(color);
  return (
    <div class={`dc-color${open ? " open" : ""}`} ref={wrap}>
      <div class="dc-color-field">
        <button type="button" class="dc-color-toggle" aria-label={`${name}: ${hex || "no color selected"}`} aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span class={`dc-color-swatch${color === null ? " empty" : ""}`} style={color === null ? undefined : { background: hex }} />
          <span class={color === null ? "dc-color-hex empty" : "dc-color-hex"}>{hex || "Select a color"}</span>
          <Icon name="chevronSelect" size={20} class="dc-color-chev" />
        </button>
        {c.required === false && color !== null && (
          <button
            type="button"
            class="dc-color-clear"
            aria-label={`Clear ${name}`}
            onClick={() => {
              setColor(null);
              setDraft(null);
            }}
          >
            <Icon name="close" size={10} />
          </button>
        )}
      </div>
      {open && (
        <div class={`dc-color-pop${alignEnd ? " align-end" : ""}`} ref={pop} role="dialog" aria-label={name}>
          <div
            class="dc-color-area"
            ref={area}
            style={{ backgroundColor: `hsl(${hsv.h} 100% 50%)` }}
            role="slider"
            tabIndex={0}
            aria-label="Saturation and brightness"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(hsv.s * 100)}
            aria-valuetext={`Saturation ${Math.round(hsv.s * 100)}%, brightness ${Math.round(hsv.v * 100)}%`}
            onKeyDown={onAreaKey}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              pickAt(e);
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) pickAt(e);
            }}
          >
            <span class="dc-color-thumb" style={{ left: `${hsv.s * 100}%`, top: `${(1 - hsv.v) * 100}%`, background: toHex(hsvToRgb(hsv)) }} />
          </div>
          <input class="dc-color-hue" type="range" min={0} max={360} step={1} value={hsv.h} aria-label="Hue" onInput={(e) => pick({ ...hsv, h: Number(e.currentTarget.value) })} />
          <label class="dc-color-input">
            <span aria-hidden="true">#</span>
            <input
              type="text"
              aria-label="Hex color"
              maxLength={7}
              spellcheck={false}
              autocomplete="off"
              value={draft ?? hex.slice(1).toLowerCase()}
              onInput={(e) => type(e.currentTarget.value)}
              onBlur={() => setDraft(null)}
            />
          </label>
        </div>
      )}
    </div>
  );
}
