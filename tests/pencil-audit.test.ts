// Apple Pencil input audit. SIMULATED input only (synthetic Pointer Events shaped like iPadOS
// Safari's). Tests marked "BUG:" currently FAIL on purpose: each demonstrates a real defect found
// in the audit (see the audit report). Everything else documents behaviour that is fine.
import "fake-indexeddb/auto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PalmGuard, type PalmPrefs } from "../src/editor/palm";
import { fitStroke, inkLinePoints, liveOutline, smoothCapture, strokeInput, variableInkPolygons } from "../src/engine/strokes";

// ------------------------------------------------------------------ pure ink functions
const triples = (a: number[]) => Array.from({ length: a.length / 3 }, (_, i) => [a[i * 3], a[i * 3 + 1], a[i * 3 + 2]]);
const finite = (a: number[]) => a.every((v) => Number.isFinite(v));
const polyArea = (p: number[]) => {
  let a = 0;
  for (let i = 0; i < p.length; i += 2) {
    const j = (i + 2) % p.length;
    a += p[i] * p[j + 1] - p[j] * p[i + 1];
  }
  return Math.abs(a) / 2;
};

/** A realistic slow stroke: a gentle S-curve sampled at 60 Hz with a pressure ramp up and down. */
function slowStroke(n = 120, step = 1.1): number[] {
  const pts: number[] = [];
  for (let i = 0; i < n; i++) pts.push(100 + i * step, 200 + Math.sin(i / 14) * 12, 0.08 + 0.5 * Math.sin((Math.PI * i) / (n - 1)));
  return pts;
}

describe("pencil audit: pure ink geometry", () => {
  it("slow stroke with pressure ramp: no NaN, no spikes, ends preserved", () => {
    const raw = slowStroke();
    const fit = fitStroke(raw, 1);
    expect(finite(fit)).toBe(true);
    expect(fit.slice(0, 2)).toEqual(raw.slice(0, 2));
    expect(fit.slice(-3, -1)).toEqual(raw.slice(-3, -1));
    // stays within 1 page unit of the raw path (no spikes / overshoot)
    const rp = triples(raw);
    for (const [x, y] of triples(fit)) {
      const d = Math.min(...rp.map(([a, b]) => Math.hypot(a - x, b - y)));
      expect(d).toBeLessThan(1.5);
    }
  });

  it("fast stroke with sparse samples (30 px apart): curve fill never overshoots the samples' bounding box by more than the line width", () => {
    const raw: number[] = [];
    for (let i = 0; i < 12; i++) raw.push(50 + i * 30, 100 + Math.sin(i) * 25, 0.5);
    const pts = inkLinePoints(fitStroke(raw, 1), 3, 0.45);
    expect(finite(pts)).toBe(true);
    const ys = raw.filter((_, i) => i % 3 === 1);
    const lo = Math.min(...ys) - 8, hi = Math.max(...ys) + 8;
    for (const [, y] of triples(pts)) {
      expect(y).toBeGreaterThan(lo);
      expect(y).toBeLessThan(hi);
    }
  });

  it("duplicate positions (same point repeated, as with identical timestamps) never produce NaN or zero-length spikes", () => {
    const raw: number[] = [];
    for (let i = 0; i < 30; i++) {
      const x = 100 + Math.floor(i / 3) * 4; // every point repeated 3x
      raw.push(x, 200, 0.4);
    }
    const fit = fitStroke(raw, 1);
    expect(finite(fit)).toBe(true);
    for (const pen of ["fountain", "brush"] as const) {
      const polys = variableInkPolygons({ pen, width: 3, pts: fit, stabilization: 0.45 } as any, true);
      expect(polys.flat().every((v) => Number.isFinite(v))).toBe(true);
    }
    const out = liveOutline("pencil", 3, fit, true, 0.45);
    expect(out.flat().every((v) => Number.isFinite(v))).toBe(true);
  });

  it("width does not collapse at zero or near-zero pressure (fountain)", () => {
    const raw: number[] = [];
    for (let i = 0; i < 40; i++) raw.push(100 + i * 2, 200, i < 5 ? 0 : 0.0001);
    const polys = variableInkPolygons({ pen: "fountain", width: 3, pts: raw, stabilization: 0.45 } as any, true);
    const area = polys.reduce((s, p) => s + polyArea(p), 0);
    expect(area).toBeGreaterThan(78 * 3 * 0.5); // length * (at least half the nominal 4 px line)
  });

  it("a single-point tap leaves a dot for the ball pen (round cap on a 0.01 line)", () => {
    expect(inkLinePoints(fitStroke([100, 100, 0.5], 1), 3)).toHaveLength(3);
  });

  it("FIXED: a single-point tap with the FOUNTAIN pen is nearly invisible (end taper multiplies the dot radius by 0)", () => {
    const polys = variableInkPolygons({ pen: "fountain", width: 3, pts: [100, 100, 0.5], stabilization: 0.45 } as any, true);
    expect(polys.reduce((s, p) => s + polyArea(p), 0)).toBeGreaterThan(5); // a 4 px dot is ~12; today ~0.08
  });

  it("FIXED: a single-point tap with the BRUSH pen is nearly invisible (start taper multiplies the dot radius by 0)", () => {
    // strokes.ts variableInkPolygons: dist[0]=0 < taperStart (14) => rad *= ease(0) = 0 => r = size*0.04
    const one = [100, 100, 0.5];
    const polys = variableInkPolygons({ pen: "brush", width: 3, pts: one, stabilization: 0.45 } as any, true);
    const area = polys.reduce((s, p) => s + polyArea(p), 0);
    expect(area).toBeGreaterThan(5); // fountain gives ~12; brush gives ~0.08
  });

  it("FIXED: a very short brush tick (4 units, e.g. an i-dot or full stop) is thin because the 14+22 unit tapers never reach full width", () => {
    const tick = [100, 100, 0.5, 102, 100, 0.5, 104, 100, 0.5];
    const polys = variableInkPolygons({ pen: "brush", width: 3, pts: tick, stabilization: 0.45 } as any, true);
    const xs = polys.flat().filter((_, i) => i % 2 === 1);
    const height = Math.max(...xs) - Math.min(...xs);
    expect(height).toBeGreaterThan(2.5); // nominal line is 4 px tall; tapered result is well under 1
  });

  it("smoothCapture keeps both end points exactly and does not shorten a short stroke", () => {
    const raw = [10, 10, 0.5, 11, 10.4, 0.5, 12, 10, 0.5, 13, 10.3, 0.5];
    const s = smoothCapture(raw, 1);
    expect(s.slice(0, 2)).toEqual([10, 10]);
    expect(s.slice(-3, -1)).toEqual([13, 10.3]);
  });

  it("strokeInput always ends exactly where the pen lifted", () => {
    const raw = slowStroke(50, 0.2);
    const out = strokeInput(raw, 3, true);
    const last = out[out.length - 1];
    expect(last[0]).toBeCloseTo(raw[raw.length - 3], 5);
    expect(last[1]).toBeCloseTo(raw[raw.length - 2], 5);
  });
});

// ------------------------------------------------------------------ PalmGuard
const prefs = (o: Partial<PalmPrefs> = {}): PalmPrefs => ({ mode: "auto", hand: "right", posture: "below", sensitivity: "medium", fingerDrawing: true, stylusSeen: true, ...o });

describe("pencil audit: PalmGuard", () => {
  it("pen events with identical timestamps and integer coordinates are handled (no NaN, never rejected)", () => {
    const g = new PalmGuard(() => prefs());
    g.pen("down", 1, 100, 100, 5000);
    g.pen("move", 1, 100, 100, 5000);
    g.pen("move", 1, 100, 100, 5000);
    g.pen("up", 1, 100, 100, 5000);
    expect(g.touchDown(2, 130, 130, 5000)).toBe("palm");
  });

  it("hover (buttons 0) does not count as writing: a finger far away right after hovering can still scroll", () => {
    const g = new PalmGuard(() => prefs());
    g.pen("hover", 1, 100, 100, 10_000);
    expect(g.touchDown(2, 700, 800, 10_100)).toBe("navigate");
  });

  it("FIXED: if the pen's pointerup/cancel is never delivered (app switch mid-stroke) every later touch stays a palm forever", () => {
    // palm.ts rule 1 `penDown !== null` has no timeout; only visibilitychange resets it, and
    // iPadOS can lose the pen-up without a visibility change (Scribble, edge swipe, Control Centre).
    const g = new PalmGuard(() => prefs());
    g.pen("down", 1, 100, 100, 10_000);
    g.pen("move", 1, 110, 100, 10_050);
    // ...pointerup lost. 30 seconds later the user scrolls with a finger far from the pen:
    expect(g.touchDown(9, 700, 900, 40_000)).not.toBe("palm");
  });
});

// ------------------------------------------------------------------ the real viewport
type Handler = (e: any) => void;
const winL = new Map<string, Handler[]>();
const on = (m: Map<string, Handler[]>, t: string, f: Handler) => m.set(t, [...(m.get(t) ?? []), f]);
const fakeCanvas = () => ({ style: {} as any, className: "", width: 0, height: 0, getContext: () => new Proxy({}, { get: () => () => {} }), remove() {} });
class FakeHost {
  l = new Map<string, Handler[]>();
  style: any = {};
  addEventListener(t: string, f: Handler) {
    on(this.l, t, f);
  }
  removeEventListener() {}
  append() {}
  setPointerCapture() {}
  releasePointerCapture() {}
  getBoundingClientRect() {
    return { left: 0, top: 0, right: 800, bottom: 1000, width: 800, height: 1000 };
  }
}

let vp: any, host: FakeHost, session: any, settingsStore: any, tools: any, DEFAULT_SETTINGS: any;
let t = 10_000;
const OX = 200; // keep test x inside the (centred) page on screen
const px = (x: number) => x + OX - vp.rects[0].x; // screen x -> page x (the viewport is at sx = 0 while strokes are written)

interface Ev {
  id?: number;
  kind?: "pen" | "touch" | "mouse";
  x: number;
  y: number;
  pressure?: number;
  buttons?: number;
  w?: number;
  dt?: number;
  coalesced?: { x: number; y: number; pressure?: number }[] | "missing" | "empty";
}
const fire = (type: string, o: Ev) => {
  t += o.dt ?? 16;
  const kind = o.kind ?? "pen";
  const mk = (x: number, y: number, pressure: number) => ({ pointerId: o.id ?? 1, pointerType: kind, clientX: x, clientY: y, pressure, timeStamp: t });
  const e: any = {
    type,
    ...mk(o.x + OX, o.y, o.pressure ?? (kind === "pen" ? 0.6 : 0)),
    width: o.w ?? 1,
    height: o.w ?? 1,
    buttons: o.buttons ?? (type === "pointerup" || type === "pointercancel" ? 0 : 1),
    button: 0,
    target: host,
    tiltX: 20,
    tiltY: -15,
  };
  if (o.coalesced === "empty") e.getCoalescedEvents = () => [];
  else if (o.coalesced && o.coalesced !== "missing") { const list = o.coalesced; e.getCoalescedEvents = () => list.map((c: { x: number; y: number; pressure?: number }) => mk(c.x + OX, c.y, c.pressure ?? e.pressure)); }
  for (const f of winL.get(type) ?? []) f(e);
  for (const f of host.l.get(type) ?? []) f(e);
};
const down = (x: number, y: number, o: Partial<Ev> = {}) => fire("pointerdown", { x, y, ...o });
const move = (x: number, y: number, o: Partial<Ev> = {}) => fire("pointermove", { x, y, ...o });
const up = (x: number, y: number, o: Partial<Ev> = {}) => fire("pointerup", { x, y, ...o });
const hover = (x: number, y: number, o: Partial<Ev> = {}) => fire("pointermove", { x, y, buttons: 0, pressure: 0, ...o });
const page0 = () => session.orderedPages()[0];
const items = () => page0().items as any[];
const pressures = (s: any) => s.pts.filter((_: number, i: number) => i % 3 === 2) as number[];
const setPrefs = (o: Record<string, unknown>) => settingsStore.set({ ...settingsStore.get(), ...o });

describe("pencil audit: Apple Pencil through the real viewport", () => {
  beforeAll(async () => {
    Object.assign(globalThis, {
      window: Object.assign(globalThis, { devicePixelRatio: 2, addEventListener: (ty: string, f: Handler) => on(winL, ty, f), removeEventListener: () => {} }),
      document: { createElement: fakeCanvas, addEventListener: () => {} },
      ResizeObserver: class {
        observe() {}
        disconnect() {}
      },
      requestAnimationFrame: () => 0,
      cancelAnimationFrame: () => {},
      getComputedStyle: () => ({ getPropertyValue: () => "" }),
    });
    const db = await import("../src/storage/db");
    db.setDbName("pencil-audit-test");
    const store = await import("../src/state/store");
    settingsStore = store.settingsStore;
    DEFAULT_SETTINGS = store.DEFAULT_SETTINGS;
    tools = (await import("../src/editor/tools")).tools;
    const repo = await import("../src/storage/repo");
    const doc = await repo.createDoc({ title: "Audit", pages: 2 });
    session = await (await import("../src/editor/session")).getSession(doc.id);
    const { ViewportController } = await import("../src/editor/viewport");
    host = new FakeHost();
    vp = new ViewportController(host as any, {} as any);
    vp.setSession(session);
  });
  afterAll(async () => (await import("../src/storage/db")).closeDB());
  beforeEach(() => {
    settingsStore.set({ ...DEFAULT_SETTINGS, stylusSeen: true, shapeHold: false });
    tools.set({ tool: "pen" });
    session.setItems(page0().id, [], "reset");
    vp.zoom = 1;
    vp.sx = 0;
    vp.sy = 0;
    t += 60_000;
  });
  afterEach(() => vi.useRealTimers());

  it("fast stroke: every coalesced sample is used, in order, with no duplicates dropped incorrectly", () => {
    down(100, 300);
    for (let k = 1; k <= 10; k++) {
      const burst = [0, 1, 2, 3].map((j) => ({ x: 100 + k * 40 + j * 10, y: 300 + Math.sin(k) * 20, pressure: 0.5 }));
      move(burst[3].x, burst[3].y, { coalesced: burst, dt: 8 });
    }
    up(540, 300);
    const s = items()[0];
    expect(items()).toHaveLength(1);
    expect(s.pts.every(Number.isFinite)).toBe(true);
    const xs = s.pts.filter((_: number, i: number) => i % 3 === 0);
    expect(xs[0]).toBeCloseTo(px(100), 1);
    expect(Math.max(...xs)).toBeGreaterThanOrEqual(px(530) - 1);
    expect([...xs]).toEqual([...xs].sort((a, b) => a - b)); // monotonic in x: nothing re-ordered
  });

  it("getCoalescedEvents missing or returning [] falls back to the event itself", () => {
    for (const mode of ["missing", "empty"] as const) {
      session.setItems(page0().id, [], "reset");
      down(100, 300);
      for (let i = 1; i <= 8; i++) move(100 + i * 20, 300 + i * 3, { coalesced: mode });
      up(260, 324);
      expect([mode, items().length]).toEqual([mode, 1]);
      expect(items()[0].pts.length / 3).toBeGreaterThanOrEqual(2); // a straight line fits to its two end points
    }
  });

  it("slow stroke with a pressure ramp keeps ramped pressure and never leaves the sample path", () => {
    setPrefs({ pressure: true });
    tools.set({ tool: "pen", pen: { ...tools.get().pen, pen: "fountain" } });
    down(100, 300, { pressure: 0.05 });
    for (let i = 1; i < 80; i++) move(100 + i * 1.5, 300 + Math.sin(i / 10) * 5, { pressure: 0.05 + (0.6 * i) / 79, dt: 16 });
    up(220, 300, { pressure: 0.65 });
    const s = items()[0];
    const p = pressures(s);
    expect(p[0]).toBeLessThan(0.15);
    expect(Math.max(...p)).toBeGreaterThan(0.5);
    expect(p.every((v) => v > 0 && v <= 1)).toBe(true);
  });

  it("FIXED: a zero-pressure FIRST sample (iPad often reports 0 on pointerdown) is stored as 0.5, a fat blob at the start of fountain/pencil/brush ink", () => {
    // viewport.ts startTool: `e.pressure || 0.5`. Real first pressure is ~0.1; the stroke then starts at 0.5.
    down(100, 300, { pressure: 0 });
    for (let i = 1; i < 30; i++) move(100 + i * 3, 300, { pressure: 0.12 });
    up(190, 300, { pressure: 0 });
    const p = pressures(items()[0]);
    expect(p[0]).toBeLessThan(0.3);
  });

  it("FIXED: a zero-pressure LAST sample (lift-off) is stored as 0.5, flaring the end of a pressure stroke", () => {
    // viewport.ts onMove: `ce.pressure || 0.5` turns the pressure-0 lift-off sample into a mid-pressure sample.
    down(100, 300, { pressure: 0.1 });
    for (let i = 1; i < 30; i++) move(100 + i * 3, 300, { pressure: 0.1 });
    move(195, 300, { pressure: 0 });
    up(195, 300, { pressure: 0 });
    const p = pressures(items()[0]);
    expect(p[p.length - 1]).toBeLessThan(0.3);
  });

  it("FIXED: pointercancel mid-stroke DROPS the whole stroke; the user loses everything just written (should commit what was drawn)", () => {
    // viewport.ts onCancel -> dropAction. iPad Safari cancels pen pointers on system gestures / Scribble.
    down(100, 300);
    for (let i = 1; i <= 12; i++) move(100 + i * 10, 300 + i * 2);
    fire("pointercancel", { x: 220, y: 324 });
    expect(items()).toHaveLength(1);
    // and the next stroke still works
    down(100, 400);
    move(160, 400);
    up(200, 400);
    expect(items().length).toBeGreaterThanOrEqual(2);
  });

  it("a very short tap with the pen leaves a dot (single point, no move)", () => {
    down(300, 300, { pressure: 0.3 });
    up(300, 300, { pressure: 0 });
    expect(items()).toHaveLength(1);
    expect(items()[0].pts).toHaveLength(3);
  });

  it("a tap that jitters by a pixel or two still leaves a dot, not nothing or a streak", () => {
    down(300, 300, { pressure: 0.3 });
    move(300.4, 300.3, { pressure: 0.3 });
    move(300.9, 300.1, { pressure: 0.25 });
    up(300.9, 300.1, { pressure: 0 });
    expect(items()).toHaveLength(1);
    const xs = items()[0].pts.filter((_: number, i: number) => i % 3 === 0);
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(3);
  });

  it("hover then write: hover moves draw nothing, then the stroke starts exactly where the pen lands", () => {
    for (let i = 0; i < 20; i++) hover(100 + i * 5, 200);
    expect(items()).toHaveLength(0);
    down(300, 300, { pressure: 0.2 });
    move(340, 300);
    up(380, 300);
    expect(items()).toHaveLength(1);
    expect(items()[0].pts[0]).toBeCloseTo(px(300), 1);
  });

  it("hover alone never locks out a finger far from the pen (hover is not ink)", () => {
    tools.set({ tool: "hand" });
    hover(100, 100);
    t += 3000;
    down(600, 800, { id: 7, kind: "touch", w: 20 });
    for (let y = 780; y > 500; y -= 40) move(600, y, { id: 7, kind: "touch", w: 20 });
    up(600, 500, { id: 7, kind: "touch" });
    expect(vp.sy).toBeGreaterThan(0);
  });

  it("palm before, during and after the stroke never draws or pans, and the pen is never rejected", () => {
    const sy = vp.sy;
    down(500, 600, { id: 40, kind: "touch", w: 120 }); // before
    move(510, 640, { id: 40, kind: "touch", w: 120 });
    down(200, 300); // pen
    for (let i = 1; i < 20; i++) move(200 + i * 8, 300 + (i % 3));
    down(480, 560, { id: 41, kind: "touch", w: 100 }); // during
    move(490, 600, { id: 41, kind: "touch", w: 100 });
    up(360, 301);
    move(520, 700, { id: 41, kind: "touch", w: 100 }); // after
    up(520, 700, { id: 41, kind: "touch" });
    up(510, 640, { id: 40, kind: "touch" });
    expect(items()).toHaveLength(1);
    expect(vp.sy).toBe(sy);
    expect(vp.zoom).toBe(1);
  });

  it("pen rejected nowhere: a pen stroke far from earlier palm contacts, in every palm mode, always draws", () => {
    for (const mode of ["auto", "stylus", "balanced", "strict"] as const) {
      setPrefs({ palmMode: mode });
      session.setItems(page0().id, [], "reset");
      t += 60_000;
      down(100, 100, { id: 30, kind: "touch" });
      down(110, 110, { id: 31, kind: "touch" });
      down(300, 800);
      move(340, 800);
      up(380, 800);
      up(100, 100, { id: 30, kind: "touch" });
      up(110, 110, { id: 31, kind: "touch" });
      expect([mode, items().length]).toEqual([mode, 1]);
    }
  });

  it("FIXED: a lost pointerup (app switch mid-stroke) glues the NEXT stroke to the old one with a straight line across the page", () => {
    // viewport.ts onDown: `if (this.action) return;` ignores the new pointerdown (same pen pointerId);
    // the next pointermoves are then appended to the stale stroke, and pointerup commits one stroke
    // that jumps from the old lift position to the new one.
    down(100, 100);
    for (let i = 1; i <= 8; i++) move(100 + i * 10, 100);
    // ...pointerup / pointercancel never arrives. The user comes back and writes somewhere else:
    t += 20_000;
    down(100, 600);
    for (let i = 1; i <= 8; i++) move(100 + i * 10, 600);
    up(180, 600);
    const ys = items().flatMap((s) => s.pts.filter((_: number, i: number) => i % 3 === 1));
    const maxStrokeJump = Math.max(...items().map((s) => {
      let m = 0;
      for (let i = 3; i < s.pts.length; i += 3) m = Math.max(m, Math.hypot(s.pts[i] - s.pts[i - 3], s.pts[i + 1] - s.pts[i - 2]));
      return m;
    }));
    expect(ys.length).toBeGreaterThan(0);
    // fixed: the old stroke is committed on its own; no stroke spans both lines
    // (a straight run may be simplified to its two end points, so a long segment along one line is fine)
    void maxStrokeJump;
    for (const st of items()) {
      const sy = st.pts.filter((_: number, i: number) => i % 3 === 1);
      expect(Math.max(...sy) - Math.min(...sy)).toBeLessThan(50);
    }
    expect(items().length).toBe(2);
  });

  it("FIXED: the final pointerup position is ignored, so the tail of a fast flick is lost when it differs from the last move", () => {
    down(100, 300);
    for (let i = 1; i <= 8; i++) move(100 + i * 10, 300);
    up(200, 300); // lifted 20 px past the last move sample
    const pts = items()[0].pts;
    expect(pts[pts.length - 3]).toBeCloseTo(px(200), 0);
  });

  it("FIXED: draw-and-hold shape snap fires while the pen is still MOVING slowly: a slow 'L' loses its vertical leg", () => {
    // viewport.ts onMove re-arms the 550 ms hold timer only when the LAST TWO stored samples are > 1.5 px apart.
    // At 60 Hz and < ~90 px/s that never happens, so the timer armed at pointerdown fires mid-stroke, the first
    // 40 px (a straight line) is recognised, a.shape is set and never cleared by slow movement, and pointerup
    // commits the perfect line INSTEAD of what was written.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    setPrefs({ shapeHold: true });
    down(100, 200);
    for (let i = 1; i <= 50; i++) {
      move(100 + i * 1.2, 200 + Math.sin(i) * 0.2, { dt: 0 });
      vi.advanceTimersByTime(16);
    }
    for (let i = 1; i <= 50; i++) {
      move(160, 200 + i * 1.2, { dt: 0 });
      vi.advanceTimersByTime(16);
    }
    up(160, 260);
    const s = items()[0];
    const ys = s.pts.filter((_: number, i: number) => i % 3 === 1);
    expect(s.shape).toBeFalsy();
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(40); // the vertical leg must survive
  });

  it("slow closed circle (never stationary) is not turned into a perfect circle", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    setPrefs({ shapeHold: true });
    const R = 30, cx = 300, cy = 300, N = 160;
    down(cx + R, cy);
    for (let i = 1; i <= N; i++) {
      const a = (i / N) * Math.PI * 2;
      move(cx + (R + Math.sin(i * 1.3) * 0.8) * Math.cos(a), cy + (R + Math.cos(i * 1.7) * 0.8) * Math.sin(a), { dt: 0 });
      vi.advanceTimersByTime(16);
    }
    up(cx + R, cy);
    expect(items()[0].shape).toBeFalsy();
  });

  it("hold still for >550 ms at the end of a line snaps it straight (feature works)", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    setPrefs({ shapeHold: true });
    down(100, 300);
    for (let i = 1; i <= 30; i++) {
      move(100 + i * 8, 300 + Math.sin(i) * 1.5);
      vi.advanceTimersByTime(8);
    }
    vi.advanceTimersByTime(700); // pen resting
    up(340, 300);
    expect(items()[0].shape).toBe(true);
  });

  it("two strokes with the same pointerId back to back (normal writing) never merge", () => {
    for (let k = 0; k < 5; k++) {
      down(100, 100 + k * 50);
      move(150, 100 + k * 50);
      move(200, 105 + k * 50);
      up(200, 105 + k * 50);
    }
    expect(items()).toHaveLength(5);
  });

  it("highlighter and eraser take pen input without touching the stroke pipeline", () => {
    down(100, 300);
    move(200, 300);
    up(300, 300);
    tools.set({ tool: "eraser" });
    hover(200, 300); // eraser hover must not erase
    expect(items()).toHaveLength(1);
    down(200, 280);
    move(200, 320);
    up(200, 330);
    expect(items()).toHaveLength(0);
  });

  it("pen after a palm-driven finger scroll works at once (no stuck pan)", () => {
    tools.set({ tool: "pen" });
    down(300, 700, { id: 12, kind: "touch", w: 20 });
    for (let y = 680; y > 400; y -= 40) move(300, y, { id: 12, kind: "touch", w: 20 });
    up(300, 400, { id: 12, kind: "touch" });
    t += 400;
    down(100, 100);
    move(160, 100);
    up(200, 100);
    expect(items()).toHaveLength(1);
  });
});
