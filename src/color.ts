// Color math for the Color Picker. Discord stores a color as an RGB integer (0x000000–0xFFFFFF).

export interface Hsv {
  /** 0–360 */
  h: number;
  /** 0–1 */
  s: number;
  /** 0–1 */
  v: number;
}

export const toHex = (n: number) => "#" + n.toString(16).padStart(6, "0").toUpperCase();

/** Reads "5865F2" or "#5865f2"; null while the text isn't a full 6-digit color */
export function parseHex(text: string): number | null {
  const m = /^\s*#?([0-9a-f]{6})\s*$/i.exec(text);
  return m ? parseInt(m[1], 16) : null;
}

export function rgbToHsv(n: number): Hsv {
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d + 6) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  return { h: h * 60, s: max ? d / max : 0, v: max };
}

export function hsvToRgb({ h, s, v }: Hsv): number {
  const channel = (n: number) => {
    const k = (n + h / 60) % 6;
    return Math.round((v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255);
  };
  return (channel(5) << 16) | (channel(3) << 8) | channel(1);
}
