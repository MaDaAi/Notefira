// Graph numbers erase like ink (erasable text), normal text boxes never do.
// Drives the real editor viewport with synthetic Pointer Events (see palm.test.ts).
import "fake-indexeddb/auto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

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
const fire = (type: string, o: { id: number; x: number; y: number }) => {
  t += 16;
  const e = { type, pointerId: o.id, pointerType: "pen", clientX: o.x, clientY: o.y, timeStamp: t, width: 1, height: 1, pressure: 0.6, buttons: type === "pointerup" ? 0 : 1, button: 0, target: host };
  for (const f of winL.get(type) ?? []) f(e);
  for (const f of host.l.get(type) ?? []) f(e);
};
/** Rub the eraser along a path given in PAGE coordinates. */
const rub = (pts: [number, number][]) => {
  const r = vp.rects[0];
  const s = (x: number, y: number) => ({ x: (r.x + x) * vp.zoom - vp.sx, y: (r.y + y) * vp.zoom - vp.sy });
  const p0 = s(pts[0][0], pts[0][1]);
  fire("pointerdown", { id: 1, ...p0 });
  for (const [x, y] of pts.slice(1)) fire("pointermove", { id: 1, ...s(x, y) });
  const pl = s(pts[pts.length - 1][0], pts[pts.length - 1][1]);
  fire("pointerup", { id: 1, ...pl });
};
const items = () => session.orderedPages()[0].items as any[];
const across = (b: { x: number; y: number; w: number; h: number }): [number, number][] =>
  Array.from({ length: 9 }, (_, i) => [b.x - 6 + ((b.w + 12) * i) / 8, b.y + b.h / 2] as [number, number]);

const normalText = { id: "plain1", kind: "text", x: 40, y: 700, w: 120, h: 30, text: "hello", size: 14, color: "#000000", font: "sans", bold: false, italic: false, underline: false, align: "left", t0: 1 };

describe("eraser and graph numbers", () => {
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
    db.setDbName("graph-eraser-test");
    const store = await import("../src/state/store");
    settingsStore = store.settingsStore;
    DEFAULT_SETTINGS = store.DEFAULT_SETTINGS;
    tools = (await import("../src/editor/tools")).tools;
    graphItems = (await import("../src/engine/graphs")).graphItems;
    const repo = await import("../src/storage/repo");
    const doc = await repo.createDoc({ title: "Graph eraser", pages: 1 });
    session = await (await import("../src/editor/session")).getSession(doc.id);
    const { ViewportController } = await import("../src/editor/viewport");
    host = new FakeHost();
    vp = new ViewportController(host as any, {} as any);
    vp.setSession(session);
  });
  afterAll(async () => (await import("../src/storage/db")).closeDB());

  beforeEach(() => {
    settingsStore.set({ ...DEFAULT_SETTINGS, stylusSeen: true });
    vp.zoom = 1;
    vp.sx = 0;
    vp.sy = 0;
    t += 60_000;
  });

  const setEraser = (mode: "stroke" | "precision" | "exact", highlighterOnly = false) => {
    const cur = tools.get().eraser;
    tools.set({ tool: "eraser", eraser: { ...cur, mode, size: 3, highlighterOnly } });
  };
  const setup = () => {
    const g = graphItems({ kind: "four", x0: 60, y0: 100, x1: 460, y1: 500, color: "#1a1a1a", width: 2, grid: false, xMax: 10, yMax: 10, now: 1 });
    session.setItems(session.orderedPages()[0].id, [...g, { ...normalText }], "reset");
    return { numbers: g.filter((i: any) => i.kind === "text" && /^-?\d+$/.test(i.text) && i.text !== "0") as any[] };
  };

  for (const mode of ["stroke", "precision", "exact"] as const) {
    it(`${mode}: rubbing a graph number removes it; the normal text box stays; undo restores`, () => {
      const { numbers } = setup();
      const target = numbers.find((n) => n.text === "10") ?? numbers[0];
      setEraser(mode);
      const before = items().length;
      rub(across(target));
      expect(items().some((i) => i.id === target.id)).toBe(false);
      expect(items().length).toBe(before - 1); // only that number (not the axis, not its neighbours)
      // other numbers survive
      expect(items().filter((i) => i.kind === "text" && i.erasable).length).toBeGreaterThan(5);
      // normal text box is never touched, even rubbed right across the middle
      rub(across(normalText));
      expect(items().some((i) => i.id === "plain1")).toBe(true);
      session.undo(); // the rub over the plain text changed nothing, so one undo is the number
      expect(items().some((i) => i.id === target.id)).toBe(true);
    });
  }

  it("highlighter only: graph numbers stay", () => {
    const { numbers } = setup();
    const target = numbers[0];
    setEraser("stroke", true);
    const before = items().length;
    rub(across(target));
    expect(items().length).toBe(before);
    expect(items().some((i) => i.id === target.id)).toBe(true);
  });

  it("rubbing inside a filled rectangle removes only the fill", () => {
    const pid = session.orderedPages()[0].id;
    const rect = { id: "box1", kind: "stroke", pen: "ballpoint", color: "#2f6fd6", width: 2, pts: [200, 200, 0.5, 400, 200, 0.5, 400, 400, 0.5, 200, 400, 0.5], shape: true, closed: true, fill: "#2f6fd633", t0: 1, t1: 2 };
    session.setItems(pid, [rect], "reset");
    setEraser("stroke");
    rub([[260, 300], [340, 300], [260, 310], [340, 310]]);
    expect(items()).toHaveLength(1);
    expect(items()[0].id).toBe("box1");
    expect(items()[0].fill).toBeUndefined();
  });
});
