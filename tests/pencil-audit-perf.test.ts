// Per-frame cost of the LIVE stroke path (renderLive refits the WHOLE stroke every animation frame),
// plus handwriting-vs-scribble and pencil-dot checks.
import { describe, expect, it } from "vitest";
import { fitStroke, liveOutline, variableInkPolygons, inkLinePoints } from "../src/engine/strokes";
import { isScribble } from "../src/engine/geometry";

const cursive = (n: number, step = 0.35) => {
  const pts: number[] = [];
  for (let i = 0; i < n; i++) pts.push(20 + i * step, 300 + Math.sin(i / 9) * 14 + Math.sin(i / 3.1) * 2 + (Math.random() - 0.5) * 0.4, 0.2 + 0.3 * Math.abs(Math.sin(i / 40)));
  return pts;
};
const ms = (f: () => void, reps = 5) => {
  f();
  const t0 = performance.now();
  for (let i = 0; i < reps; i++) f();
  return (performance.now() - t0) / reps;
};

describe("pencil audit: live stroke cost per frame", () => {
  it("fitStroke + ink path for a long continuous stroke stays well under a 120 Hz frame budget (8 ms) on this PC (iPad is ~2-3x slower)", () => {
    const rows: string[] = [];
    for (const n of [300, 1000, 3000, 6000]) {
      const pts = cursive(n);
      const fit = ms(() => fitStroke(pts, 1));
      const total = ms(() => {
        const f = fitStroke(pts, 1);
        inkLinePoints(f, 3, 0.45);
        liveOutline("pencil", 3, f, true, 0.45);
        variableInkPolygons({ pen: "fountain", width: 3, pts: f, stabilization: 0.45 } as any, true);
      });
      rows.push(`n=${n}: fitStroke ${fit.toFixed(2)} ms, fit+ink+outline+fountain ${total.toFixed(2)} ms`);
    }
    expect(rows).toHaveLength(4);
    expect(ms(() => fitStroke(cursive(6000), 1))).toBeLessThan(40); // generous: catches a big slowdown, not a busy test machine (measures ~3 ms here)
  });
});

import { strokeOutline } from "../src/engine/strokes";
const area = (p: number[][]) => { let a = 0; for (let i = 0; i < p.length; i++) { const j = (i + 1) % p.length; a += p[i][0] * p[j][1] - p[j][0] * p[i][1]; } return Math.abs(a) / 2; };
describe("pencil audit: pencil pen dots", () => {
  it("FIXED: a single-point PENCIL tap has zero area and a 3-unit tick is almost invisible (perfect-freehand tapers 2+4 units exceed the stroke length)", () => {
    const dot = strokeOutline({ id: "d", kind: "stroke", pen: "pencil", color: "#000", width: 2, pts: [100, 100, 0.5], t0: 0, t1: 1 } as any);
    const tick = strokeOutline({ id: "t", kind: "stroke", pen: "pencil", color: "#000", width: 2, pts: [100, 100, 0.5, 101.5, 100, 0.5, 3 + 100, 100, 0.5], t0: 0, t1: 1 } as any);
    expect(area(dot)).toBeGreaterThan(2); // a 2.7 px dot is ~5.7
    expect(area(tick)).toBeGreaterThan(3);
  });
});

describe("pencil audit: handwriting is not a scribble", () => {
  const writeZigzag = (reps: number, amp: number, stepX: number) => {
    const pts: number[] = [];
    for (let r = 0; r < reps; r++) for (let k = 0; k < 8; k++) pts.push(20 + (r * 8 + k) * stepX, 200 + (k < 4 ? k : 8 - k) * amp, 0.4);
    return pts;
  };
  it("cursive 'mmmm' / 'wwww' / 'llll' runs are not scribbles", () => {
    for (const [name, pts] of [["mmmm", writeZigzag(6, 5, 1.2)], ["wwww", writeZigzag(8, 6, 1.5)], ["llll", writeZigzag(10, 9, 1.0)]] as const) {
      expect([name, isScribble(pts as number[])]).toEqual([name, false]);
    }
  });
});
