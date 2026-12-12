// Eraser "keep grid", scribble-erase vs grid lines, and pen draw-and-hold shape fill, through the real viewport.
import "fake-indexeddb/auto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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
let vp: any, host: FakeHost, session: any, settingsStore: any, tools: any, DEFAULT_SETTINGS: any, graphItems: any;
let t = 10_000;
const fire = (type: string, o: { id?: number; x: number; y: number }) => {
  t += 16;
  const e = { type, pointerId: o.id ?? 1, pointerType: "pen", clientX: o.x, clientY: o.y, timeStamp: t, width: 1, height: 1, pressure: 0.6, buttons: type === "pointerup" ? 0 : 1, button: 0, target: host };
  for (const f of winL.get(type) ?? []) f(e);
  for (const f of host.l.get(type) ?? []) f(e);
};
const scr = (x: number, y: number) => {
  const r = vp.rects[0];
  return { x: (r.x + x) * vp.zoom - vp.sx, y: (r.y + y) * vp.zoom - vp.sy };
};
/** Pen path in PAGE coordinates. */
const stroke = (pts: [number, number][], step?: () => void) => {
  fire("pointerdown", scr(...pts[0]));
  for (const [x, y] of pts.slice(1)) {
    fire("pointermove", scr(x, y));
    step?.();
  }
  const l = pts[pts.length - 1];
  fire("pointerup", scr(l[0], l[1]));
};
const items = () => session.orderedPages()[0].items as any[];
const gridLines = () => items().filter((i) => i.kind === "stroke" && i.grid);

describe("grid lines, eraser and pen shape fill", () => {
  beforeAll(async () => {
    Object.assign(globalThis, {
      window: Object.assign(globalThis, { devicePixelRatio: 2, addEventListener: (ty: string, f: Handler) => on(winL, ty, f), removeEventListener: () => {} }),
      document: { createElement: fakeCanvas, addEventListener: () => {}, removeEventListener: () => {}, visibilityState: "visible" },
      ResizeObserver: class {
        observe() {}
        disconnect() {}
      },
      requestAnimationFrame: () => 0,
      cancelAnimationFrame: () => {},
      getComputedStyle: () => ({ getPropertyValue: () => "" }),
    });
    const db = await import("../src/storage/db");
    db.setDbName("grid-eraser-fill-test");
    const store = await import("../src/state/store");
    settingsStore = store.settingsStore;
    DEFAULT_SETTINGS = store.DEFAULT_SETTINGS;
    tools = (await import("../src/editor/tools")).tools;
    graphItems = (await import("../src/engine/graphs")).graphItems;
    const repo = await import("../src/storage/repo");
    const doc = await repo.createDoc({ title: "Grid", pages: 1 });
    session = await (await import("../src/editor/session")).getSession(doc.id);
    const { ViewportController } = await import("../src/editor/viewport");
    host = new FakeHost();
    vp = new ViewportController(host as any, {} as any);
    vp.setSession(session);
  });
  afterAll(async () => (await import("../src/storage/db")).closeDB());
  beforeEach(() => {
    settingsStore.set({ ...DEFAULT_SETTINGS, stylusSeen: true, shapeHold: false });
    vp.zoom = 1;
    vp.sx = 0;
    vp.sy = 0;
    vp.action = null;
    vp.pointers.clear();
    t += 60_000;
  });
  afterEach(() => vi.useRealTimers());

  // ------------------------------------------------------------ eraser keepGrid
  const seedGraph = () => {
    const g = graphItems({ kind: "four", x0: 60, y0: 100, x1: 460, y1: 500, color: "#1a1a1a", width: 2, grid: true, xMax: 10, yMax: 10, now: 1 });
    session.setItems(session.orderedPages()[0].id, g, "reset");
    // a horizontal grid line, and an x half-way between two vertical ones (so only that one line is crossed)
    const gl = g.filter((i: any) => i.kind === "stroke" && i.grid) as any[];
    const horiz = gl.filter((s) => s.pts[1] === s.pts[4]);
    const vert = gl.filter((s) => s.pts[0] === s.pts[3]).sort((a, b) => a.pts[0] - b.pts[0]);
    const line = horiz[Math.floor(horiz.length / 3)];
    const x = (vert[3].pts[0] + vert[4].pts[0]) / 2;
    return { line, x, y: line.pts[1], total: gl.length };
  };
  const rubAcross = (x: number, y: number) => stroke(Array.from({ length: 9 }, (_, i) => [x, y - 8 + (16 * i) / 8] as [number, number]));
  const setEraser = (mode: "stroke" | "precision" | "exact", keepGrid: boolean) =>
    tools.set({ tool: "eraser", eraser: { ...tools.get().eraser, mode, size: 3, highlighterOnly: false, keepGrid } });

  it("keepGrid defaults to on", () => expect(tools.get().eraser.keepGrid).toBe(true));

  for (const mode of ["stroke", "precision", "exact"] as const) {
    it(`${mode}: keepGrid on leaves a grid line you rub across between ticks alone`, () => {
      const { line, x, y, total } = seedGraph();
      setEraser(mode, true);
      rubAcross(x, y);
      expect(items().some((i) => i.id === line.id)).toBe(true);
      expect(gridLines()).toHaveLength(total);
    });
    it(`${mode}: keepGrid off erases it`, () => {
      const { line, x, y, total } = seedGraph();
      setEraser(mode, false);
      rubAcross(x, y);
      // whole-stroke mode removes it; the partial modes cut it (the original line is replaced by its pieces)
      expect(items().some((i) => i.id === line.id)).toBe(false);
      if (mode === "stroke") expect(gridLines()).toHaveLength(total - 1);
      else expect(gridLines().length).toBeGreaterThanOrEqual(total - 1);
    });
  }

  it("keepGrid on still erases ordinary ink that crosses the grid", () => {
    const { x, y } = seedGraph();
    const ink = { id: "ink1", kind: "stroke", pen: "ballpoint", color: "#000", width: 2, pts: [x - 20, y - 30, 0.5, x - 20, y + 30, 0.5], t0: 0, t1: 1 };
    session.setItems(session.orderedPages()[0].id, [...items(), ink], "ink");
    setEraser("stroke", true);
    stroke(Array.from({ length: 9 }, (_, i) => [x - 30 + (20 * i) / 8, y - 10] as [number, number]));
    expect(items().some((i) => i.id === "ink1")).toBe(false);
  });

  it("scribble-erasing over a graph never takes its grid lines (ordinary ink under it goes)", () => {
    const { total } = seedGraph();
    const ink = { id: "ink2", kind: "stroke", pen: "ballpoint", color: "#000", width: 2, pts: [200, 250, 0.5, 240, 250, 0.5, 280, 250, 0.5], t0: 0, t1: 1 };
    session.setItems(session.orderedPages()[0].id, [...items(), ink], "ink");
    tools.set({ tool: "pen" });
    const pts: [number, number][] = [];
    for (let r = 0; r < 9; r++) for (let i = 0; i <= 6; i++) pts.push([r % 2 ? 300 - (100 * i) / 6 : 200 + (100 * i) / 6, 215 + r * 9]);
    stroke(pts);
    expect(items().some((i) => i.id === "ink2")).toBe(false); // the scribble worked...
    expect(gridLines()).toHaveLength(total); // ...and the grid is all there
    expect(items().every((i) => i.id !== "ink2" && !(i.kind === "stroke" && !i.shape && !i.grid && i.pts.length > 40))).toBe(true); // no scribble stroke was added
  });

  it("scribbleTargets skips grid lines and legacy faint shape strokes", async () => {
    const { scribbleTargets } = await import("../src/engine/geometry");
    const g = graphItems({ kind: "four", x0: 60, y0: 100, x1: 460, y1: 500, color: "#1a1a1a", width: 2, grid: true, xMax: 10, yMax: 10, now: 1 });
    const scrib: number[] = [];
    for (let i = 0; i < 40; i++) scrib.push(i % 2 ? 460 : 60, 100 + i * 10, 0.5);
    const hit = scribbleTargets(g, scrib, 4);
    expect(hit.some((s) => s.grid)).toBe(false);
    const legacy = g.filter((i: any) => i.grid).map((i: any) => ({ ...i, grid: undefined }));
    expect(scribbleTargets(legacy, scrib, 4)).toHaveLength(0);
  });

  // ------------------------------------------------------------ pen draw-and-hold fill
  const circle = (cx = 300, cy = 400, R = 50, N = 40): [number, number][] =>
    Array.from({ length: N + 1 }, (_, i) => [cx + R * Math.cos((i / N) * Math.PI * 2), cy + R * Math.sin((i / N) * Math.PI * 2)] as [number, number]);
  const holdCircle = () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    settingsStore.set({ ...settingsStore.get(), shapeHold: true });
    session.setItems(session.orderedPages()[0].id, [], "reset");
    const pts = circle();
    fire("pointerdown", scr(...pts[0]));
    for (const [x, y] of pts.slice(1)) {
      fire("pointermove", scr(x, y));
      vi.advanceTimersByTime(8);
    }
    vi.advanceTimersByTime(700); // hold still
    const l = pts[pts.length - 1];
    fire("pointerup", scr(l[0], l[1]));
    return items().filter((i) => i.kind === "stroke");
  };

  it("pen hold: a closed shape gets fill = colour + 33 when Fill is on", () => {
    tools.set({ tool: "pen", pen: { ...tools.get().pen, color: "#1a73e8" }, shapes: { ...tools.get().shapes, filled: true } });
    const s = holdCircle();
    expect(s).toHaveLength(1);
    expect(s[0].shape).toBe(true);
    expect(s[0].closed).toBe(true);
    expect(s[0].fill).toBe("#1a73e833");
  });
  it("pen hold: no fill when Fill is off", () => {
    tools.set({ tool: "pen", pen: { ...tools.get().pen, color: "#1a73e8" }, shapes: { ...tools.get().shapes, filled: false } });
    const s = holdCircle();
    expect(s).toHaveLength(1);
    expect(s[0].closed).toBe(true);
    expect(s[0].fill).toBeUndefined();
  });
  it("pen hold: an open shape (a straight line) is never filled", () => {
    tools.set({ tool: "pen", shapes: { ...tools.get().shapes, filled: true } });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    settingsStore.set({ ...settingsStore.get(), shapeHold: true });
    session.setItems(session.orderedPages()[0].id, [], "reset");
    fire("pointerdown", scr(100, 300));
    for (let i = 1; i <= 30; i++) {
      fire("pointermove", scr(100 + i * 8, 300 + Math.sin(i) * 1.5));
      vi.advanceTimersByTime(8);
    }
    vi.advanceTimersByTime(700);
    fire("pointerup", scr(340, 300));
    const s = items().filter((i) => i.kind === "stroke");
    expect(s).toHaveLength(1);
    expect(s[0].shape).toBe(true);
    expect(s[0].closed).toBeFalsy();
    expect(s[0].fill).toBeUndefined();
  });
  it("highlighter hold: never filled, even with Fill on", () => {
    tools.set({ tool: "highlighter", shapes: { ...tools.get().shapes, filled: true } });
    const s = holdCircle();
    expect(s.length).toBeGreaterThan(0);
    expect(s.every((x) => x.fill === undefined)).toBe(true);
  });
});
