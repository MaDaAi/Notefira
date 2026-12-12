import { describe, expect, it } from "vitest";
import { fmtPi, graphItems, graphPreview, niceStep, type GraphKind, type GraphOptions } from "../src/engine/graphs";
import { validateItem } from "../src/model/format";
import type { Stroke, TextEl } from "../src/model/types";

const base = (o: Partial<GraphOptions> = {}): GraphOptions => ({
  kind: "four",
  x0: 100,
  y0: 100,
  x1: 400,
  y1: 300,
  color: "#1a1a1a",
  width: 2,
  grid: false,
  xMax: 10,
  yMax: 10,
  now: 1000,
  ...o,
});
const strokes = (items: any[]) => items.filter((i) => i.kind === "stroke") as Stroke[];
const texts = (items: any[]) => items.filter((i) => i.kind === "text") as TextEl[];
const labels = (items: any[]) => texts(items).map((t) => t.text);
const xy = (s: Stroke) => s.pts.filter((_, i) => i % 3 !== 2);

describe("niceStep", () => {
  it("picks 1, 2, 5 x 10^n", () => {
    expect(niceStep(10, 10)).toBe(1);
    expect(niceStep(20, 10)).toBe(2);
    expect(niceStep(100, 10)).toBe(10);
    expect(niceStep(1000, 10)).toBe(100);
    expect(niceStep(1000, 5)).toBe(200);
    expect(niceStep(7, 10)).toBe(1);
    expect(niceStep(0.5, 10)).toBe(0.05);
    expect(niceStep(1e6, 10)).toBe(1e5);
  });
  it("never gives more than maxTicks ticks", () => {
    for (const m of [0.3, 1, 3, 7, 13, 99, 250, 4000, 123456]) expect(m / niceStep(m, 10)).toBeLessThanOrEqual(10 + 1e-9);
  });
  it("handles bad input", () => {
    expect(niceStep(0, 10)).toBe(1);
    expect(niceStep(NaN, 10)).toBe(1);
  });
});

describe("graph geometry", () => {
  it("four: axes cross at the box centre and span the box", () => {
    const [xa, ya] = strokes(graphItems(base()));
    expect(xy(xa)).toEqual([100, 200, 400, 200]);
    expect(xy(ya)).toEqual([250, 300, 250, 100]);
  });
  it("quadrant1: origin bottom-left", () => {
    const [xa, ya] = strokes(graphItems(base({ kind: "quadrant1" })));
    expect(xy(xa)).toEqual([100, 300, 400, 300]);
    expect(xy(ya)).toEqual([100, 300, 100, 100]);
  });
  it("half: origin bottom-middle, x both ways, y up", () => {
    const [xa, ya] = strokes(graphItems(base({ kind: "half" })));
    expect(xy(xa)).toEqual([100, 300, 400, 300]);
    expect(xy(ya)).toEqual([250, 300, 250, 100]);
    const l = labels(graphItems(base({ kind: "half" })));
    expect(l).toContain("-10");
    expect(l).toContain("10");
  });
  it("axes3d: x, y, z axes with labels, z goes down-left", () => {
    const items = graphItems(base({ kind: "axes3d", grid: true }));
    const [xa, ya, za] = strokes(items);
    expect(xa.pts[0]).toBe(ya.pts[0]);
    expect(za.pts[3]).toBeLessThan(za.pts[0]);
    expect(za.pts[4]).toBeGreaterThan(za.pts[1]);
    expect(labels(items).sort()).toEqual(["x", "y", "z"]);
    expect(strokes(items).every((s) => s.opacity === undefined)).toBe(true); // grid ignored
  });
  it("reversed drag gives the same graph", () => {
    const a = graphItems(base({ x0: 400, y0: 300, x1: 100, y1: 100 }));
    const b = graphItems(base());
    expect(strokes(a).map(xy)).toEqual(strokes(b).map(xy));
    expect(labels(a)).toEqual(labels(b));
  });
  it("enforces a minimum size", () => {
    const [xa, ya] = strokes(graphItems(base({ kind: "quadrant1", x0: 50, y0: 50, x1: 52, y1: 51 })));
    expect(xa.pts[3] - xa.pts[0]).toBeGreaterThanOrEqual(40);
    expect(ya.pts[1] - ya.pts[4]).toBeGreaterThanOrEqual(40);
    expect(graphItems(base({ x0: 5, y0: 5, x1: 5, y1: 5 })).length).toBeGreaterThan(0);
  });
  it("preview is axes + arrowheads only", () => {
    const p = graphPreview(base({ kind: "four" }));
    expect(p.length).toBe(2 + 4);
    expect(graphPreview(base({ kind: "quadrant1" })).length).toBe(2 + 2);
    expect(p.every((q) => !q.closed && q.xy.length >= 4)).toBe(true);
  });
  it("uses the given colour, width and timestamp", () => {
    const items = graphItems(base({ color: "#ff0000", width: 4, now: 777 }));
    const s = strokes(items)[0];
    expect(s.color).toBe("#ff0000");
    expect(s.width).toBe(4);
    expect(s.t0).toBe(777);
    expect(s.shape).toBe(true);
    expect(s.pen).toBe("ballpoint");
    expect(texts(items).every((t) => t.color === "#ff0000")).toBe(true);
  });
});

describe("scale and labels", () => {
  it("four reflects the scale: -10..10, no -0", () => {
    const l = labels(graphItems(base()));
    expect(l).toContain("-10");
    expect(l).toContain("10");
    expect(l).not.toContain("-0");
    expect(l.filter((t) => t === "0").length).toBe(1);
    expect(l).toContain("x");
    expect(l).toContain("y");
  });
  it("supports decimals without float noise", () => {
    const l = labels(graphItems(base({ kind: "quadrant1", xMax: 0.5, yMax: 0.3 })));
    expect(l.some((t) => /\d{6,}/.test(t))).toBe(false);
    expect(l).toContain("0.5");
    expect(l).toContain("0.3");
    const all = labels(graphItems(base({ kind: "quadrant1", xMax: 1, yMax: 1, x1: 900, y1: 900 })));
    expect(all).toContain("0.3");
    expect(all).not.toContain("0.30000000000000004");
  });
  it("puts the end tick at max, a padding before the arrow tip, when max is not a multiple of the step", () => {
    const items = graphItems(base({ kind: "quadrant1", xMax: 13, yMax: 13, x0: 0, y0: 0, x1: 400, y1: 400 }));
    expect(labels(items)).toContain("13");
    const xs = strokes(items)
      .filter((s) => s.pts.length === 6 && xy(s)[0] === xy(s)[2])
      .map((s) => xy(s)[0]);
    const last = Math.max(...xs);
    expect(last).toBeLessThan(400); // strictly inside the box
    const arrLen = 400 - last; // the arrow tip is on the box edge, so this is the room left for it
    expect(arrLen).toBeGreaterThanOrEqual(10);
    // the arrowhead itself is shorter than the gap
    const [xa] = strokes(items);
    const head = strokes(items).filter((s) => s.pts.length >= 9 && xy(s).some((v, i) => i % 2 === 0 && v === xa.pts[3]));
    for (const h of head) for (let i = 0; i < h.pts.length; i += 3) expect(h.pts[i]).toBeGreaterThanOrEqual(last);
  });
  it("labels never overlap on a crowded axis", () => {
    const items = graphItems(base({ kind: "quadrant1", x0: 0, y0: 0, x1: 120, y1: 120, xMax: 1000000, yMax: 1000000 }));
    const xl = texts(items)
      .filter((t) => t.text !== "0" && t.text !== "x" && t.text !== "y" && t.align === "center")
      .sort((a, b) => a.x - b.x);
    for (let i = 1; i < xl.length; i++) expect(xl[i].x).toBeGreaterThanOrEqual(xl[i - 1].x + xl[i - 1].w - 0.01);
  });
  it("clamps silly scales", () => {
    expect(() => graphItems(base({ xMax: -5, yMax: NaN }))).not.toThrow();
    expect(() => graphItems(base({ xMax: 1e12, yMax: 0 }))).not.toThrow();
    expect(graphItems(base({ xMax: 1e12 })).length).toBeLessThan(150);
  });
  it("labels:false leaves no text and the same strokes", () => {
    for (const kind of ["quadrant1", "half", "four", "axes3d"] as GraphKind[]) {
      const on = graphItems(base({ kind, grid: true }));
      const off = graphItems(base({ kind, grid: true, labels: false }));
      expect(texts(off).length).toBe(0);
      expect(strokes(off).map(xy)).toEqual(strokes(on).map(xy));
    }
  });
  it("every text item is erasable and still valid", () => {
    for (const kind of ["quadrant1", "half", "four", "axes3d"] as GraphKind[])
      for (const piX of [false, true]) {
        const t = texts(graphItems(base({ kind, piX })));
        expect(t.length).toBeGreaterThan(0);
        for (const e of t) {
          expect(e.erasable).toBe(true);
          expect(validateItem(e)).toBe(true);
        }
      }
    expect(validateItem({ ...texts(graphItems(base()))[0], erasable: "yes" })).toBe(false);
  });
  it("font size scales but stays within 7..14", () => {
    const small = texts(graphItems(base({ x1: 140, y1: 140 })))[0].size;
    const big = texts(graphItems(base({ x1: 3000, y1: 3000 })))[0].size;
    expect(small).toBeGreaterThanOrEqual(7);
    expect(big).toBeLessThanOrEqual(14);
    expect(big).toBeGreaterThan(small);
  });
});

describe("fmtPi", () => {
  it("writes quarters of pi as fractions", () => {
    expect(fmtPi(0)).toBe("0");
    expect(fmtPi(0.25)).toBe("π/4");
    expect(fmtPi(0.5)).toBe("π/2");
    expect(fmtPi(0.75)).toBe("3π/4");
    expect(fmtPi(1)).toBe("π");
    expect(fmtPi(1.5)).toBe("3π/2");
    expect(fmtPi(2)).toBe("2π");
    expect(fmtPi(-0.5)).toBe("-π/2");
    expect(fmtPi(-2)).toBe("-2π");
    expect(fmtPi(2.3)).toBe("2.3π");
  });
});

describe("x axis in multiples of pi", () => {
  it("xMax 2 runs to 2π with pi labels on the x axis only", () => {
    const l = labels(graphItems(base({ piX: true, xMax: 2, yMax: 10 })));
    expect(l).toContain("2π");
    expect(l).toContain("-2π");
    expect(l).toContain("10"); // y stays decimal
    const xl = l.filter((t) => t.includes("π"));
    expect(xl.length).toBeGreaterThan(2);
    for (const t of xl) expect(t).toMatch(/^-?(\d*π(\/\d)?)$/);
  });
  it("ticks sit at quarter steps", () => {
    const items = graphItems(base({ kind: "quadrant1", piX: true, xMax: 2, x0: 0, y0: 0, x1: 800, y1: 300 }));
    const l = labels(items);
    expect(l).toContain("2π");
    expect(l.some((t) => t === "π" || t === "π/2")).toBe(true);
  });
  it("is valid and has no overlapping text", () => {
    for (const kind of ["quadrant1", "half", "four"] as const)
      for (const [xMax, yMax] of [[1, 5], [2, 2], [4, 10], [2.3, 3], [8, 8]]) {
        const items = graphItems({ ...base({ kind, x0: 0, y0: 0, x1: 300, y1: 240, grid: true, xMax, yMax, piX: true }) });
        for (const it of items) expect(validateItem(it)).toBe(true);
        const tx = texts(items);
        for (let i = 0; i < tx.length; i++)
          for (let j = i + 1; j < tx.length; j++) {
            const a = tx[i], b = tx[j];
            const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
            expect(overlap, `${kind} ${xMax}/${yMax}: "${a.text}" overlaps "${b.text}"`).toBe(false);
          }
      }
  });
});

describe("grid", () => {
  it("grid adds thin translucent lines, off adds none", () => {
    const off = graphItems(base({ grid: false }));
    const on = graphItems(base({ grid: true }));
    expect(on.length).toBeGreaterThan(off.length);
    expect(labels(on)).toEqual(labels(off));
    const thin = strokes(on).filter((s) => s.opacity === 0.16);
    expect(thin.length).toBe(on.length - off.length);
    expect(thin.every((s) => s.width === Math.max(0.3, Math.min(0.8, 2 * 0.25)))).toBe(true);
    expect(strokes(off).every((s) => s.opacity === undefined)).toBe(true);
  });
  // the same arrowhead length graphs.ts uses (box 100..400 x 100..300 by default)
  const arrLenOf = (o: GraphOptions) => {
    const w = Math.abs(o.x1 - o.x0), h = Math.abs(o.y1 - o.y0);
    const fs = Math.min(14, Math.max(7, Math.min(w, h) / 22));
    return Math.max(Math.min(10, Math.max(5, fs * 0.9)), o.width * 3.5);
  };
  it("grid lines run on past the last tick to just short of the arrowheads, never past the box", () => {
    for (const kind of ["quadrant1", "half", "four"] as GraphKind[]) {
      const o = base({ kind, grid: true });
      const arr = arrLenOf(o);
      const grid = strokes(graphItems(o)).filter((s) => s.opacity === 0.16);
      expect(grid.length).toBeGreaterThan(0);
      const xsAll: number[] = [], ysAll: number[] = [];
      for (const g of grid) {
        const p = xy(g);
        for (let i = 0; i < p.length; i += 2) {
          xsAll.push(p[i]);
          ysAll.push(p[i + 1]);
        }
      }
      expect(Math.min(...xsAll)).toBeGreaterThanOrEqual(o.x0);
      expect(Math.max(...xsAll)).toBeLessThanOrEqual(o.x1);
      expect(Math.min(...ysAll)).toBeGreaterThanOrEqual(o.y0);
      expect(Math.max(...ysAll)).toBeLessThanOrEqual(o.y1);
      // beyond the last tick: right end and top end are the arrow base, within arrLen(+1) of the box edge
      expect(o.x1 - Math.max(...xsAll)).toBeLessThanOrEqual(arr + 1);
      expect(Math.min(...ysAll) - o.y0).toBeLessThanOrEqual(arr + 1);
      expect(o.x1 - Math.max(...xsAll)).toBeGreaterThan(0);
      // and further than the last tick: the farthest tick is clearly inside that end
      const ticks = strokes(graphItems(base({ kind, grid: false }))).filter((s) => s.width === Math.max(0.5, 2 * 0.7));
      const lastTickX = Math.max(...ticks.flatMap((s) => xy(s).filter((_, i) => i % 2 === 0)));
      expect(Math.max(...xsAll)).toBeGreaterThan(lastTickX);
      if (kind === "four") {
        expect(Math.min(...xsAll) - o.x0).toBeLessThanOrEqual(arr + 1);
        expect(o.y1 - Math.max(...ysAll)).toBeLessThanOrEqual(arr + 1);
      }
    }
  });
  it("grid strokes carry grid:true and validate; axes, ticks and arrows do not", () => {
    const items = graphItems(base({ grid: true }));
    const grid = strokes(items).filter((s) => s.opacity === 0.16);
    expect(grid.every((s) => s.grid === true)).toBe(true);
    expect(strokes(items).filter((s) => s.opacity !== 0.16).every((s) => !s.grid)).toBe(true);
    for (const g of grid) expect(validateItem(JSON.parse(JSON.stringify(g)))).toBeTruthy();
    expect(validateItem({ ...grid[0], grid: "yes" } as any)).toBeFalsy();
  });
  it("isGridLine: grid strokes and legacy faint shape strokes yes; axes, ticks, ink and highlighter no", async () => {
    const { isGridLine } = await import("../src/engine/geometry");
    const items = graphItems(base({ grid: true }));
    for (const s of strokes(items)) expect(isGridLine(s)).toBe(s.opacity === 0.16);
    const legacy = { ...strokes(items).find((s) => s.opacity === 0.16)!, grid: undefined } as Stroke;
    delete (legacy as any).grid;
    expect(isGridLine(legacy)).toBe(true);
    const ink: Stroke = { id: "i", kind: "stroke", pen: "ballpoint", color: "#000", width: 2, pts: [0, 0, 1, 5, 5, 1], t0: 0, t1: 0 };
    expect(isGridLine(ink)).toBe(false);
    expect(isGridLine({ ...ink, shape: true })).toBe(false);
    expect(isGridLine({ ...ink, opacity: 0.2 })).toBe(false); // faint but freehand
    expect(isGridLine({ ...ink, shape: true, opacity: 0.38, pen: "highlighter" })).toBe(false);
    expect(isGridLine({ ...ink, pen: "highlighter", opacity: 0.5, grid: undefined })).toBe(false);
    expect(isGridLine(texts(items)[0])).toBe(false);
  });
  it("big scales stay small", () => {
    for (const kind of ["quadrant1", "half", "four"] as GraphKind[]) {
      const n = graphItems(base({ kind, xMax: 1000, yMax: 1000, grid: true })).length;
      expect(n).toBeLessThan(120);
    }
  });
});

describe("validity", () => {
  it("every item validates and ids are unique", () => {
    for (const kind of ["quadrant1", "half", "four", "axes3d"] as GraphKind[]) {
      for (const grid of [false, true]) {
        const items = graphItems(base({ kind, grid, xMax: 7.5, yMax: 3 }));
        expect(items.length).toBeGreaterThan(0);
        for (const it of items) expect(validateItem(it)).toBe(true);
        expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
      }
    }
  });
});

describe("graph labels near the origin", () => {
  it("no two numbers or axis names overlap, for small scales in every kind", async () => {
    const { graphItems } = await import("../src/engine/graphs");
    for (const kind of ["quadrant1", "half", "four"] as const)
      for (const [xMax, yMax] of [[5, 5], [10, 10], [5, 20], [3, 3]]) {
        const texts = graphItems({ kind, x0: 0, y0: 0, x1: 240, y1: 240, color: "#130d0c", width: 2, grid: true, xMax, yMax }).filter((i) => i.kind === "text") as any[];
        for (let i = 0; i < texts.length; i++)
          for (let j = i + 1; j < texts.length; j++) {
            const a = texts[i], b = texts[j];
            const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
            expect(overlap, `${kind} ${xMax}/${yMax}: "${a.text}" overlaps "${b.text}"`).toBe(false);
          }
      }
  });
});

describe("label placement by glyphs", () => {
  it("y numbers have the middle of their digits within 1 unit of their tick, at several sizes", () => {
    for (const kind of ["quadrant1", "half", "four"] as GraphKind[]) {
      for (const [w, h] of [[160, 120], [300, 200], [400, 300], [600, 520]]) {
        const items = graphItems(base({ kind, x0: 50, y0: 80, x1: 50 + w, y1: 80 + h, grid: false, labels: true }));
        const hticks = strokes(items).filter((s) => {
          const p = xy(s);
          return p.length === 4 && p[1] === p[3] && Math.abs(p[2] - p[0]) < 12;
        });
        const tickYs = hticks.map((s) => xy(s)[1]);
        const ylabels = texts(items).filter((tx) => tx.align === "right" && tx.text !== "0");
        expect(ylabels.length).toBeGreaterThan(0);
        for (const tx of ylabels) {
          const baseline = tx.y + 4 + tx.size;
          const middle = baseline - 0.36 * tx.size;
          const nearest = Math.min(...tickYs.map((y) => Math.abs(y - middle)));
          expect([kind, w, tx.text, nearest <= 1]).toEqual([kind, w, tx.text, true]);
        }
      }
    }
  });
});
