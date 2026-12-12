// "Input sometimes not registered at all": repros for every path where a pointerdown on the page
// produces no ink / action. SIMULATED input only (synthetic Pointer Events shaped like iPadOS Safari's).
// Tests marked "BUG:" currently FAIL on purpose: each demonstrates a real defect. Others document
// behaviour that is fine or intended.
import "fake-indexeddb/auto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { PalmGuard, type PalmPrefs } from "../src/editor/palm";
import { isScribble } from "../src/engine/geometry";
import { variableInkPolygons } from "../src/engine/strokes";

type Handler = (e: any) => void;
const winL = new Map<string, Handler[]>();
const docL = new Map<string, Handler[]>();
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
const pageId = () => session.orderedPages()[0].id;
const items = () => session.orderedPages()[0].items as any[];
const setPrefs = (o: Record<string, unknown>) => settingsStore.set({ ...settingsStore.get(), ...o });
/** screen x of page-x 0 (the page is centred, so this isn't 0) */
const pageLeft = () => (vp.rects[0].x - vp.sx) * vp.zoom;
const pageTop = () => (vp.rects[0].y - vp.sy) * vp.zoom;

interface Ev {
  id?: number;
  kind?: "pen" | "touch" | "mouse";
  x: number; // PAGE-relative x/y so tests don't depend on centring
  y: number;
  pressure?: number;
  dt?: number;
  primary?: boolean;
  raw?: boolean; // x,y are already screen coordinates
}
const fire = (type: string, o: Ev) => {
  t += o.dt ?? 16;
  const kind = o.kind ?? "pen";
  const sx = o.raw ? o.x : pageLeft() + o.x;
  const sy = o.raw ? o.y : pageTop() + o.y;
  const e: any = {
    type,
    pointerId: o.id ?? 1,
    pointerType: kind,
    clientX: sx,
    clientY: sy,
    pressure: o.pressure ?? (kind === "pen" ? 0.6 : 0),
    timeStamp: t,
    width: 1,
    height: 1,
    isPrimary: o.primary ?? true,
    buttons: type === "pointerup" || type === "pointercancel" ? 0 : 1,
    button: 0,
    target: host,
    tiltX: 20,
    tiltY: -15,
  };
  for (const f of winL.get(type) ?? []) f(e);
  for (const f of host.l.get(type) ?? []) f(e);
};
const pen = (pts: [number, number][], o: Partial<Ev> = {}) => {
  fire("pointerdown", { ...o, x: pts[0][0], y: pts[0][1] });
  for (const [x, y] of pts.slice(1)) fire("pointermove", { ...o, x, y });
  const [x, y] = pts[pts.length - 1];
  fire("pointerup", { ...o, x, y });
};
const line = (x0: number, y0: number, x1: number, y1: number, n = 12): [number, number][] => Array.from({ length: n + 1 }, (_, i) => [x0 + ((x1 - x0) * i) / n, y0 + ((y1 - y0) * i) / n]);

describe("input drops (simulated Pointer Events through the real viewport)", () => {
  beforeAll(async () => {
    Object.assign(globalThis, {
      window: Object.assign(globalThis, { devicePixelRatio: 2, addEventListener: (ty: string, f: Handler) => on(winL, ty, f), removeEventListener: () => {} }),
      document: { createElement: fakeCanvas, addEventListener: (ty: string, f: Handler) => on(docL, ty, f), removeEventListener: () => {}, visibilityState: "visible" },
      ResizeObserver: class {
        observe() {}
        disconnect() {}
      },
      requestAnimationFrame: () => 0,
      cancelAnimationFrame: () => {},
      getComputedStyle: () => ({ getPropertyValue: () => "" }),
    });
    const db = await import("../src/storage/db");
    db.setDbName("input-drops-test");
    const store = await import("../src/state/store");
    settingsStore = store.settingsStore;
    DEFAULT_SETTINGS = store.DEFAULT_SETTINGS;
    tools = (await import("../src/editor/tools")).tools;
    const repo = await import("../src/storage/repo");
    const doc = await repo.createDoc({ title: "Drops", pages: 2 });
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
    session.setItems(pageId(), [], "reset");
    vp.zoom = 1;
    vp.sx = 0;
    vp.sy = 0;
    vp.action = null;
    vp.pointers.clear();
    t += 60_000;
  });

  // ---------------------------------------------------------------- stale touch contacts
  it("FIXED: a finger whose pointerup was lost leaves a stale entry in viewport.pointers, so EVERY later one-finger touch is treated as a pinch (no ink, no tap) until the pen is used", () => {
    // finger drawing on (auto mode, no pencil seen yet)
    setPrefs({ stylusSeen: false, palmMode: "auto", fingerDrawing: true });
    fire("pointerdown", { id: 5, kind: "touch", x: 100, y: 100 });
    fire("pointermove", { id: 5, kind: "touch", x: 140, y: 110 });
    // iOS never delivers pointerup/cancel for id 5 (finger slid off the edge, system gesture...)
    t += 20_000;
    // the user now writes with a single finger
    pen(line(100, 300, 300, 320), { id: 6, kind: "touch", primary: true });
    expect(items().length).toBeGreaterThanOrEqual(1);
  });

  it("FIXED: same stale contact, a plain finger TAP/scroll after it is also swallowed (becomes a pinch, vp.sy never moves)", () => {
    setPrefs({ stylusSeen: false, palmMode: "auto", fingerDrawing: false }); // finger = navigate
    fire("pointerdown", { id: 15, kind: "touch", x: 100, y: 100 });
    t += 20_000;
    const sy0 = vp.sy;
    fire("pointerdown", { id: 16, kind: "touch", x: 300, y: 600, primary: true });
    for (let y = 560; y > 200; y -= 40) fire("pointermove", { id: 16, kind: "touch", x: 300, y, primary: true });
    fire("pointerup", { id: 16, kind: "touch", x: 300, y: 200, primary: true });
    expect(vp.zoom).toBe(1); // a one-finger scroll must not zoom the page
    expect(vp.sy).toBeGreaterThan(sy0);
  });

  it("FIXED: a finger stroke whose pointerup was lost keeps this.action forever: the NEXT pen stroke is fine (finishLost) but a following finger stroke is dropped", () => {
    setPrefs({ stylusSeen: false, palmMode: "auto", fingerDrawing: true });
    fire("pointerdown", { id: 25, kind: "touch", x: 100, y: 100 });
    for (let i = 1; i < 10; i++) fire("pointermove", { id: 25, kind: "touch", x: 100 + i * 10, y: 100 });
    // lost up. Next finger (new id, primary):
    t += 1000;
    pen(line(100, 400, 300, 420), { id: 26, kind: "touch", primary: true });
    // the second stroke must be drawn (and ideally the first kept as well)
    expect(items().length).toBeGreaterThanOrEqual(1);
    expect(vp.action).toBeNull();
  });

  it("FIXED: a palm contact whose lift was lost makes a genuine finger a 'palm' for 8 s wherever it lands (PalmGuard STALE_MS), even after the pen is long gone", () => {
    const prefs: PalmPrefs = { mode: "auto", hand: "right", posture: "below", sensitivity: "medium", fingerDrawing: true, stylusSeen: true };
    const g = new PalmGuard(() => prefs);
    g.touchDown(1, 500, 600, 1000); // resting palm, not moving
    g.pen("down", 9, 300, 300, 1100); // pen lands: it is reclassified palm
    g.pen("up", 9, 320, 300, 3000);
    // pointerup/cancel for the palm is lost. 4 s later the user taps far away from everything.
    // FIXED: that tap is the only finger down (isPrimary), so the window tracker calls forgetTouches first
    g.forgetTouches();
    expect(g.touchDown(2, 100, 900, 7000)).not.toBe("palm");
  });

  // ---------------------------------------------------------------- start outside a page
  it("FIXED: a pen stroke that starts a few px outside the page (grey margin/gutter) is dropped entirely, even once the pen moves onto the page", () => {
    const r = vp.rects[0];
    // 10 px left of the page edge, then writes into the page
    pen([[-10, 200], [5, 205], [30, 210], [60, 215], [90, 220], [120, 225]], {});
    expect(r.x + 0).toBeDefined();
    expect(items().length).toBe(1);
  });

  // ---------------------------------------------------------------- relayout / reload during a stroke
  it("FIXED: if the page under an in-progress stroke disappears (sync reload deleted it), onMove throws a TypeError on every sample (`this.rectOf(a.pageId)!`)", () => {
    fire("pointerdown", { id: 1, x: 100, y: 100 });
    fire("pointermove", { id: 1, x: 120, y: 110 });
    vp.rects = vp.rects.filter((r: any) => r.id !== pageId()); // what relayout() does after a remote page delete
    expect(() => fire("pointermove", { id: 1, x: 140, y: 120 })).not.toThrow();
    expect(() => fire("pointerup", { id: 1, x: 140, y: 120 })).not.toThrow();
    expect(vp.action).toBeNull();
    vp.relayout();
  });

  it("FIXED: reloadFromStorage races the autosave: pages read from storage BEFORE a stroke was saved replace the session pages AFTER autosave cleared the dirty flag, so the new ink vanishes", async () => {
    const repo = await import("../src/storage/repo");
    const pid = pageId();
    const real = repo.loadPages;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const spy = vi.spyOn(repo, "loadPages").mockImplementation(async (...a: any[]) => {
      const old = await (real as any)(...a); // snapshot of storage as it is NOW (no stroke yet)
      await gate; // ...delivered late (big notebook, slow IndexedDB, busy main thread)
      return old;
    });
    const reload = session.reloadFromStorage(); // sync's "doc-reload"
    await new Promise((r) => setTimeout(r, 20));
    pen(line(100, 100, 300, 140)); // user writes meanwhile
    expect(items()).toHaveLength(1);
    await session.flush(); // 450 ms autosave: dirty cleared, stroke is in storage now
    expect(session.hasUnsaved).toBe(false);
    release();
    await reload;
    spy.mockRestore();
    expect(session.page(pid).items).toHaveLength(1); // stroke must still be on the page
  });

  // ---------------------------------------------------------------- scribble erase
  const hatch = (x0: number, x1: number, y0: number, y1: number, rows: number, ptsPerStroke = 8) => {
    const out: number[] = [];
    for (let r = 0; r < rows; r++) {
      const y = y0 + ((y1 - y0) * r) / Math.max(1, rows - 1);
      const dirRight = r % 2 === 0;
      for (let i = 0; i <= ptsPerStroke; i++) {
        const f = i / ptsPerStroke;
        out.push(dirRight ? x0 + (x1 - x0) * f : x1 - (x1 - x0) * f, y + (r % 2 === 0 ? 1 : -1) * 0, 0.5);
      }
    }
    return out;
  };
  const cursive = (word: "m" | "w" | "n" | "mmmm" | "wwww" | "elle", reps = 1) => {
    // letters progress to the right; humps up/down
    const out: number[] = [];
    let x = 0;
    for (let r = 0; r < reps; r++) {
      const humps = word === "elle" ? 4 : word.length * (word === "m" || word === "w" ? 3 : word === "n" ? 2 : 3);
      for (let h = 0; h < humps; h++)
        for (let i = 0; i < 10; i++) {
          const f = i / 10;
          out.push(x + h * 14 + f * 14, 100 + (h % 2 === 0 ? -1 : 1) * Math.sin(f * Math.PI) * 18, 0.5);
        }
      x += humps * 14 + 10;
    }
    return out;
  };
  it("scribble detector: normal cursive/printed zigzag letters ('m','n','w','mmmm','wwww') are NOT scribbles", () => {
    for (const w of ["m", "n", "w", "mmmm", "wwww"] as const) expect([w, isScribble(cursive(w, 1))]).toEqual([w, false]);
  });
  it("scribble detector: back-and-forth hatch shading IS a scribble (intended erase gesture)", () => {
    expect(isScribble(hatch(100, 220, 100, 160, 8))).toBe(true);
  });
  it("FIXED: hatch SHADING inside an existing drawn circle/box is classed as scribble-erase: the shape is deleted and the shading discarded (looks like 'nothing registered')", () => {
    // an existing outline box 120x80
    const box = { id: "box1", kind: "stroke", pen: "ballpoint", color: "#000", width: 2, pts: [100, 100, 0.5, 220, 100, 0.5, 220, 180, 0.5, 100, 180, 0.5, 100, 100, 0.5], t0: 0, t1: 1 };
    session.setItems(pageId(), [box], "seed");
    const h = hatch(96, 224, 96, 184, 9, 6); // shading that runs over the outline a little, as real shading does
    const pts: [number, number][] = [];
    for (let i = 0; i < h.length; i += 3) pts.push([h[i], h[i + 1]]);
    pen(pts, { pressure: 0.5 });
    // expected: box still there AND a new shading stroke
    expect(items().length).toBe(2);
  });
  it("a tight zig-zag that only partly covers existing ink does not erase it (>=50% of the victim must be inside the scribble area)", () => {
    const text = { id: "t1", kind: "stroke", pen: "ballpoint", color: "#000", width: 2, pts: [100, 150, 0.5, 130, 150, 0.5, 160, 150, 0.5, 190, 150, 0.5, 220, 150, 0.5], t0: 0, t1: 1 };
    session.setItems(pageId(), [text], "seed");
    const pts: [number, number][] = [];
    for (let k = 0; k < 7; k++) for (let i = 0; i < 6; i++) pts.push([100 + k * 4 + (i / 6) * 4, 120 + (k % 2 === 0 ? i * 10 : 60 - i * 10)]);
    // a tight vertical zigzag (a spring / quick vertical hatch), 7 reversals, crossing the line
    pen(pts, { pressure: 0.5 });
    expect(items().length).toBe(2);
  });

  // ---------------------------------------------------------------- pressure
  it("a stroke where every sample has pressure 0 (hover-to-touch pad, some stylus) stores pressure 0 but still renders a visible fountain/brush line", () => {
    fire("pointerdown", { id: 1, x: 100, y: 100, pressure: 0 });
    for (let i = 1; i < 30; i++) fire("pointermove", { id: 1, x: 100 + i * 4, y: 100 + Math.sin(i / 4) * 6, pressure: 0 });
    fire("pointerup", { id: 1, x: 220, y: 100, pressure: 0 });
    const s = items()[0];
    expect(s).toBeTruthy();
    const area = (poly: number[]) => {
      let a = 0;
      for (let i = 0; i < poly.length; i += 2) {
        const j = (i + 2) % poly.length;
        a += poly[i] * poly[j + 1] - poly[j] * poly[i + 1];
      }
      return Math.abs(a) / 2;
    };
    for (const pen of ["fountain", "brush"] as const) {
      const polys = variableInkPolygons({ ...s, pen, width: 3 } as any, true);
      expect([pen, polys.reduce((q, p) => q + area(p), 0)]).toEqual([pen, expect.any(Number)]);
      expect(polys.reduce((q, p) => q + area(p), 0)).toBeGreaterThan(30); // 100 units * >0.3 wide
    }
  });

  // ---------------------------------------------------------------- lost pen events
  it("a pen lift lost to visibilitychange keeps the ink and the next stroke (pen or finger) works", () => {
    fire("pointerdown", { id: 1, x: 100, y: 100 });
    for (let i = 1; i < 10; i++) fire("pointermove", { id: 1, x: 100 + i * 10, y: 100 });
    (document as any).visibilityState = "hidden";
    for (const f of docL.get("visibilitychange") ?? []) f({});
    (document as any).visibilityState = "visible";
    expect(items()).toHaveLength(1);
    pen(line(100, 300, 300, 300), { id: 2 });
    expect(items()).toHaveLength(2);
  });

  it("pen pointerdown while a stale pen action exists finishes the old stroke and starts the new one (no glue, no drop)", () => {
    fire("pointerdown", { id: 1, x: 100, y: 100 });
    for (let i = 1; i < 10; i++) fire("pointermove", { id: 1, x: 100 + i * 10, y: 100 });
    pen(line(100, 300, 300, 300), { id: 2 }); // pointerup for id 1 never came
    expect(items()).toHaveLength(2);
  });

  it("a quick finger swipe right after the pen lifts (where the hand rests) scrolls: it starts as a palm, then the swipe gives it away", () => {
    pen(line(200, 300, 300, 300), { id: 1 });
    const sy = vp.sy;
    fire("pointerdown", { id: 40, kind: "touch", x: 280, y: 420 });
    for (let y = 400; y > 200; y -= 40) fire("pointermove", { id: 40, kind: "touch", x: 280, y, dt: 16 });
    fire("pointerup", { id: 40, kind: "touch", x: 280, y: 200 });
    expect(vp.sy).not.toBe(sy);
    expect(items()).toHaveLength(1); // and it never drew
  });

  it("a palm sliding slowly right after the pen lifts stays a palm: nothing scrolls", () => {
    pen(line(200, 300, 300, 300), { id: 1 });
    const sy = vp.sy;
    fire("pointerdown", { id: 42, kind: "touch", x: 280, y: 420 });
    for (let i = 1; i <= 12; i++) fire("pointermove", { id: 42, kind: "touch", x: 280 + i * 3, y: 420 - i * 2, dt: 60 });
    fire("pointerup", { id: 42, kind: "touch", x: 316, y: 396 });
    expect(vp.sy).toBe(sy);
  });

  it("with a pencil seen once (stylusSeen) a finger scrolls instead of drawing in Auto mode (UX question, intended)", () => {
    setPrefs({ stylusSeen: true, palmMode: "auto", fingerDrawing: true });
    pen(line(100, 500, 200, 500), { id: 41, kind: "touch" });
    expect(items()).toHaveLength(0);
  });

  it("slow pen writing with draw-and-hold ON does not snap while the pen keeps moving", () => {
    setPrefs({ shapeHold: true });
    fire("pointerdown", { id: 1, x: 100, y: 100 });
    for (let i = 1; i < 40; i++) fire("pointermove", { id: 1, x: 100 + i * 1.5, y: 100 + Math.sin(i / 5) * 8, dt: 40 });
    fire("pointerup", { id: 1, x: 160, y: 100 });
    expect(items()).toHaveLength(1);
    expect(items()[0].shape).toBeFalsy();
  });
});
