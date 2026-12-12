// Graph axes generator ("insert graph" in the Shapes tool).
// A graph is made only of ordinary strokes and text boxes, so older app versions and sync validation accept it.
import type { Item, Stroke, TextEl } from "../model/types";
import { uid } from "../model/util";
import { shapeToPts } from "./shapes";

export type GraphKind = "quadrant1" | "half" | "four" | "axes3d";

export interface GraphOptions {
  kind: GraphKind;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  color: string;
  width: number;
  grid: boolean;
  xMax: number;
  yMax: number;
  labels?: boolean;
  /** x axis counted in multiples of π (xMax 2 means the axis runs to 2π, ticks at π/2 or π/4). */
  piX?: boolean;
  now?: number;
}

type Poly = { xy: number[]; closed: boolean };

export const MIN_GRAPH_SIZE = 40;
const MAX_SCALE = 1e6;
const MIN_SCALE = 1e-6;

/** A "nice" tick step (1, 2 or 5 x 10^n) so that max/step <= maxTicks. */
export function niceStep(max: number, maxTicks: number): number {
  if (!(max > 0) || !isFinite(max)) return 1;
  const ticks = Math.max(1, Math.floor(maxTicks));
  const raw = max / ticks;
  const pow = Math.floor(Math.log10(raw));
  for (let e = pow - 1; e <= pow + 2; e++) {
    for (const m of [1, 2, 5]) {
      const s = m * Math.pow(10, e);
      if (max / s <= ticks + 1e-9) return clean(s);
    }
  }
  return clean(Math.pow(10, pow + 1));
}

function clean(v: number): number {
  return parseFloat(v.toPrecision(12));
}

/** Number to label text without float noise ("0.3", never "0.30000000000000004" or "-0"). */
function fmt(v: number): string {
  const c = clean(v);
  if (c === 0) return "0";
  return String(c);
}

/** A value in units of π as text: "π/2", "3π/4", "−2π", or "2.3π" when it isn't a quarter. */
export function fmtPi(v: number): string {
  const c = clean(v);
  if (c === 0) return "0";
  const q = c * 4;
  if (Math.abs(q - Math.round(q)) > 1e-6) return `${fmt(c)}π`;
  let num = Math.round(q),
    den = 4;
  while (den > 1 && num % 2 === 0) {
    num /= 2;
    den /= 2;
  }
  const sign = num < 0 ? "-" : "";
  const n = Math.abs(num);
  return `${sign}${n === 1 ? "" : n}π${den === 1 ? "" : "/" + den}`;
}

/** Tick step in units of π: a quarter, half, whole or "nice" multiple. */
function piStep(max: number, maxTicks: number): number {
  for (const s of [0.25, 0.5]) if (max / s <= maxTicks + 1e-9) return s;
  return Math.max(1, niceStep(max, maxTicks));
}

function clampScale(v: number): number {
  if (!isFinite(v)) return 10;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, v));
}

function box(o: GraphOptions) {
  const n = (v: number) => (isFinite(v) ? v : 0);
  let x0 = Math.min(n(o.x0), n(o.x1));
  let x1 = Math.max(n(o.x0), n(o.x1));
  let y0 = Math.min(n(o.y0), n(o.y1));
  let y1 = Math.max(n(o.y0), n(o.y1));
  if (x1 - x0 < MIN_GRAPH_SIZE) x1 = x0 + MIN_GRAPH_SIZE;
  if (y1 - y0 < MIN_GRAPH_SIZE) y1 = y0 + MIN_GRAPH_SIZE;
  return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0 };
}

function arrow(tipX: number, tipY: number, dx: number, dy: number, len: number): Poly {
  // dx,dy: unit direction the axis points in. Two barbs back from the tip.
  const a = (25 * Math.PI) / 180;
  const bx = -dx;
  const by = -dy;
  const rot = (s: number) => [bx * Math.cos(s) - by * Math.sin(s), bx * Math.sin(s) + by * Math.cos(s)];
  const [r1x, r1y] = rot(a);
  const [r2x, r2y] = rot(-a);
  return { xy: [tipX + r1x * len, tipY + r1y * len, tipX, tipY, tipX + r2x * len, tipY + r2y * len], closed: false };
}

interface Layout {
  axes: Poly[];
  arrows: Poly[];
  ticks: Poly[];
  grid: Poly[];
  texts: { text: string; x: number; y: number; w: number; h: number; align: "left" | "center" | "right" }[];
  fs: number;
}

const TEXT_PAD = 4;

const widthOf = (o: GraphOptions) => (isFinite(o.width) && o.width > 0 ? Math.min(o.width, 2000) : 2);

function layout(o: GraphOptions, full: boolean): Layout {
  const b = box(o);
  const xMax = clampScale(o.xMax);
  const yMax = clampScale(o.yMax);
  const fs = Math.min(14, Math.max(7, Math.min(b.w, b.h) / 22));
  // thick axes need a longer head, or it closes up into a blob
  const arrLen = Math.max(Math.min(10, Math.max(5, fs * 0.9)), widthOf(o) * 3.5);
  const tl = Math.max(2, fs * 0.35);
  const L: Layout = { axes: [], arrows: [], ticks: [], grid: [], texts: [], fs };
  const textH = fs * 1.3;
  const textW = (s: string) => Math.max(fs * 0.6, s.length * fs * 0.6) + 2;
  // y is where the glyphs should start; text boxes draw their text 4 units below their top edge (render.ts drawText)
  const addText = (text: string, x: number, y: number, align: "left" | "center" | "right") =>
    L.texts.push({ text, x, y: y - TEXT_PAD, w: textW(text), h: textH + TEXT_PAD, align });
  // a number centred on a tick: its digits' middle sits at the tick (digits span about 0.72 of the font size above the baseline)
  const midY = (py: number) => py - fs * 0.64;

  if (o.kind === "axes3d") {
    const ox = b.x0 + b.w * 0.3;
    const oy = b.y1 - b.h * 0.3;
    const zl = Math.min(ox - b.x0, b.y1 - oy);
    const zx = ox - zl;
    const zy = oy + zl;
    L.axes.push({ xy: [ox, oy, b.x1, oy], closed: false });
    L.axes.push({ xy: [ox, oy, ox, b.y0], closed: false });
    L.axes.push({ xy: [ox, oy, zx, zy], closed: false });
    const d = Math.SQRT1_2;
    L.arrows.push(arrow(b.x1, oy, 1, 0, arrLen), arrow(ox, b.y0, 0, -1, arrLen), arrow(zx, zy, -d, d, arrLen));
    if (full) {
      const w = textW("x");
      addText("x", b.x1 - w - 1, oy + 3, "center");
      addText("y", ox + arrLen * 0.6 + 2, b.y0, "center");
      addText("z", zx - w - 1, zy - textH / 2, "center");
    }
    return L;
  }

  const xNeg = o.kind === "half" || o.kind === "four";
  const yNeg = o.kind === "four";
  const ax = xNeg ? b.x0 + b.w / 2 : b.x0;
  const ay = yNeg ? b.y0 + b.h / 2 : b.y1;
  // the last tick sits a little before the arrow tip, not on it
  const pad = Math.max(arrLen * 1.8, 10);
  const xs = Math.max(1e-6, b.x1 - ax - pad) / xMax; // page units per x unit
  const ys = Math.max(1e-6, ay - b.y0 - pad) / yMax;
  // the grid runs on past the last tick to just short of the arrowheads
  const gx1 = b.x1 - arrLen,
    gx0 = xNeg ? b.x0 + arrLen : ax,
    gy0 = b.y0 + arrLen,
    gy1 = yNeg ? b.y1 - arrLen : ay;

  L.axes.push({ xy: [xNeg ? b.x0 : ax, ay, b.x1, ay], closed: false });
  L.axes.push({ xy: [ax, yNeg ? b.y1 : ay, ax, b.y0], closed: false });
  L.arrows.push(arrow(b.x1, ay, 1, 0, arrLen), arrow(ax, b.y0, 0, -1, arrLen));
  if (xNeg) L.arrows.push(arrow(b.x0, ay, -1, 0, arrLen));
  if (yNeg) L.arrows.push(arrow(ax, b.y1, 0, 1, arrLen));
  if (!full) return L;

  // tick values on one side of an axis: multiples of step up to max, plus max itself
  const sideValues = (max: number, neg: boolean, pi = false) => {
    const step = pi ? piStep(max, neg ? 6 : 10) : niceStep(max, neg ? 5 : 10);
    const out: number[] = [];
    const n = Math.floor(max / step + 1e-9);
    for (let k = 1; k <= n; k++) out.push(clean(k * step));
    if (max - (out.length ? out[out.length - 1] : 0) > step * 1e-6) out.push(clean(max));
    return out;
  };
  const piX = !!o.piX;
  const xfmt = (v: number) => (piX ? fmtPi(v) : fmt(v));
  const xv = sideValues(xMax, xNeg, piX);
  const yv = sideValues(yMax, yNeg);

  // which ticks get a number: from the far end inwards, skipping any that would touch the previous one
  const labelled = (vals: number[], scale: number, horizontal: boolean) => {
    const set = new Set<number>();
    let last = Infinity;
    for (let i = vals.length - 1; i >= 0; i--) {
      const pos = vals[i] * scale;
      // widest form of the label (the negative one when the axis goes both ways)
      const tw = horizontal ? textW((xNeg ? "-" : "") + xfmt(vals[i])) : textH;
      const need = tw + 3;
      const clearOfOrigin = pos >= tw * 0.9;
      if ((last === Infinity || last - pos >= need) && clearOfOrigin) {
        set.add(vals[i]);
        last = pos;
      }
    }
    return set;
  };
  const xl = labelled(xv, xs, true);
  const yl = labelled(yv, ys, false);

  const sign = xNeg ? [1, -1] : [1];
  for (const sg of sign) {
    for (const v of xv) {
      const px = ax + sg * v * xs;
      L.ticks.push({ xy: [px, ay - tl, px, ay + tl], closed: false });
      L.grid.push({ xy: [px, gy1, px, gy0], closed: false });
      const t = xfmt(sg * v);
      const w = textW(t);
      // left of the origin, keep clear of the "0" there
      const clear = sg > 0 || v * xs - w / 2 >= textW("0") + tl + 4;
      if (xl.has(v) && clear) {
        addText(t, px - w / 2, ay + tl + 1, "center");
      }
    }
  }
  for (const sg of yNeg ? [1, -1] : [1]) {
    for (const v of yv) {
      const py = ay - sg * v * ys;
      L.ticks.push({ xy: [ax - tl, py, ax + tl, py], closed: false });
      L.grid.push({ xy: [gx0, py, gx1, py], closed: false });
      // below the origin, keep clear of the "0" there
      if (yl.has(v) && (sg > 0 || v * ys >= textH * 1.5 + tl + 2)) {
        const t = fmt(sg * v);
        const w = textW(t);
        addText(t, ax - tl - 2 - w, midY(py), "right");
      }
    }
  }
  // one "0" at the origin
  {
    const w = textW("0");
    addText("0", ax - tl - 2 - w, ay + tl + 1, "right");
  }
  // axis names near the arrow tips
  {
    // just past the arrow tip, so it never sits on the last number
    addText("x", b.x1 + 2, ay - textH - 1, "left");
    addText("y", ax + arrLen * 0.6 + 2, b.y0, "center");
  }
  return L;
}

/** The axes only (no grid, no labels): cheap, for the live preview while dragging. */
export function graphPreview(o: GraphOptions): Poly[] {
  const L = layout(o, false);
  return [...L.axes, ...L.arrows];
}

export function graphItems(o: GraphOptions): Item[] {
  const L = layout(o, true);
  const t = o.now ?? Date.now();
  const width = widthOf(o);
  const stroke = (p: Poly, w: number, opacity?: number): Stroke => {
    const s: Stroke = {
      id: uid(),
      kind: "stroke",
      pen: "ballpoint",
      color: o.color,
      width: w,
      pts: shapeToPts(p.xy),
      t0: t,
      t1: t,
      shape: true,
      closed: false,
    };
    if (opacity !== undefined) s.opacity = opacity;
    return s;
  };
  const items: Item[] = [];
  const showLabels = o.labels !== false;
  if (o.grid && o.kind !== "axes3d") {
    // subtle: just enough to read values off
    const gw = Math.max(0.3, Math.min(0.8, width * 0.25));
    for (const g of L.grid) items.push({ ...stroke(g, gw, 0.16), grid: true });
  }
  for (const p of L.axes) items.push(stroke(p, width));
  for (const p of L.arrows) items.push(stroke(p, width));
  if (o.kind !== "axes3d") for (const p of L.ticks) items.push(stroke(p, Math.max(0.5, width * 0.7)));
  if (showLabels) {
    for (const s of L.texts) {
      const el: TextEl = {
        id: uid(),
        kind: "text",
        x: Math.round(s.x * 100) / 100,
        y: Math.round(s.y * 100) / 100,
        w: Math.round(s.w * 100) / 100,
        h: Math.round(s.h * 100) / 100,
        rot: 0,
        text: s.text,
        font: "sans",
        size: Math.round(L.fs * 10) / 10,
        color: o.color,
        bold: false,
        italic: false,
        underline: false,
        align: s.align,
        t0: t,
        erasable: true,
      };
      items.push(el);
    }
  }
  return items;
}
