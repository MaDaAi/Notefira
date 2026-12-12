// Two-finger tap = undo, three-finger tap = redo (src/editor/tapGestures.ts), unit rules + the real viewport.
import "fake-indexeddb/auto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { TAP, TapGestures } from "../src/editor/tapGestures";

/** Drive a TapGestures with a tiny script: land fingers at the given times, lift them at the given times. */
function run(opts: { land: number[]; lift?: number[] | number; move?: [number, number][]; penAt?: number; cancel?: boolean; penDuring?: boolean }) {
  const g = new TapGestures();
  const penAt = opts.penAt ?? -Infinity;
  opts.land.forEach((tm, i) => g.down(i + 1, 100 + i * 60, 200, 1000 + tm, penAt));
  if (opts.penDuring) g.pen();
  for (const [i, d] of opts.move ?? []) g.move(i + 1, 100 + i * 60 + d, 200);
  const lifts = Array.isArray(opts.lift) ? opts.lift : opts.land.map(() => (opts.lift as number | undefined) ?? 100);
  let res: ReturnType<TapGestures["up"]> = null;
  lifts.forEach((tm, i) => {
    const r = g.up(i + 1, 1000 + tm, opts.cancel && i === 0);
    if (r) res = r;
  });
  return res;
}

describe("TapGestures rules", () => {
  it("two fingers tapped together: undo", () => expect(run({ land: [0, 20] })).toBe("undo"));
  it("three fingers tapped together: redo", () => expect(run({ land: [0, 20, 40] })).toBe("redo"));
  it("one finger: nothing", () => expect(run({ land: [0] })).toBeNull());
  it("four fingers: nothing", () => expect(run({ land: [0, 10, 20, 30] })).toBeNull());
  it("a finger landing late (> 180 ms after the first): nothing", () => expect(run({ land: [0, TAP.landMs + 40], lift: 300 })).toBeNull());
  it("a finger landing just inside the window still counts", () => expect(run({ land: [0, TAP.landMs - 5], lift: 250 })).toBe("undo"));
  it("a finger that moves more than the slop: nothing", () => expect(run({ land: [0, 20], move: [[1, TAP.slop + 6]] })).toBeNull());
  it("small wobble within the slop still counts", () => expect(run({ land: [0, 20], move: [[1, TAP.slop - 4]] })).toBe("undo"));
  it("a slow lift (> 350 ms after the first landing): nothing", () => expect(run({ land: [0, 20], lift: TAP.liftMs + 50 })).toBeNull());
  it("right after the pen touched (< 600 ms): nothing", () => expect(run({ land: [600, 620], penAt: 1000 + 600 - 200 })).toBeNull());
  it("long enough after the pen (> 600 ms): undo", () => expect(run({ land: [0, 20], penAt: 1000 - TAP.afterPenMs - 50 })).toBe("undo"));
  it("the pen coming down while fingers are down fails it", () => expect(run({ land: [0, 20], penDuring: true })).toBeNull());
  it("a pen-down with no fingers down does not matter", () => {
    const g = new TapGestures();
    g.pen();
    g.down(1, 0, 0, 5000, -Infinity);
    g.down(2, 50, 0, 5010, -Infinity);
    expect(g.up(1, 5080)).toBeNull();
    expect(g.up(2, 5090)).toBe("undo");
  });
  it("a cancelled touch fails it", () => expect(run({ land: [0, 20], cancel: true })).toBeNull());
  it("an unknown finger lifting does nothing", () => expect(new TapGestures().up(9, 5)).toBeNull());
  it("only fires when the LAST finger lifts", () => {
    const g = new TapGestures();
    g.down(1, 0, 0, 100, -Infinity);
    g.down(2, 50, 0, 120, -Infinity);
    expect(g.up(1, 200)).toBeNull();
    expect(g.up(2, 230)).toBe("undo");
  });
  it("a failed tap does not poison the next one", () => {
    const g = new TapGestures();
    g.down(1, 0, 0, 100, -Infinity);
    g.move(1, 100, 0);
    expect(g.up(1, 150)).toBeNull();
    g.down(1, 0, 0, 2000, -Infinity);
    g.down(2, 50, 0, 2010, -Infinity);
    g.up(1, 2080);
    expect(g.up(2, 2090)).toBe("undo");
  });
  it("reset forgets fingers and failure", () => {
    const g = new TapGestures();
    g.down(1, 0, 0, 100, -Infinity);
    g.move(1, 500, 0);
    g.reset();
    g.down(1, 0, 0, 2000, -Infinity);
    g.down(2, 50, 0, 2010, -Infinity);
    g.up(1, 2060);
    expect(g.up(2, 2070)).toBe("undo");
  });
});

// ---------------------------------------------------------------- the real viewport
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
const items = () => session.orderedPages()[0].items as any[];
const pageLeft = () => (vp.rects[0].x - vp.sx) * vp.zoom;
const pageTop = () => (vp.rects[0].y - vp.sy) * vp.zoom;
const fire = (type: string, o: { id: number; kind: "pen" | "touch"; x: number; y: number; dt?: number }) => {
  t += o.dt ?? 16;
  const e: any = {
    type,
    pointerId: o.id,
    pointerType: o.kind,
    clientX: pageLeft() + o.x,
    clientY: pageTop() + o.y,
    pressure: o.kind === "pen" ? 0.6 : 0,
    timeStamp: t,
    width: 1,
    height: 1,
    isPrimary: true,
    buttons: type === "pointerup" || type === "pointercancel" ? 0 : 1,
    button: 0,
    target: host,
    tiltX: 20,
    tiltY: -15,
  };
  for (const f of winL.get(type) ?? []) f(e);
  for (const f of host.l.get(type) ?? []) f(e);
};
const penStroke = (y: number) => {
  fire("pointerdown", { id: 1, kind: "pen", x: 100, y });
  for (let i = 1; i <= 10; i++) fire("pointermove", { id: 1, kind: "pen", x: 100 + i * 15, y: y + (i % 2) * 3 });
  fire("pointerup", { id: 1, kind: "pen", x: 250, y });
};
/** Fingers land `gaps` ms after the previous, then all lift `liftAfter` ms later (page-relative positions). */
const tap = (n: number, o: { gap?: number; hold?: number; firstGap?: number } = {}) => {
  for (let i = 0; i < n; i++) fire("pointerdown", { id: 50 + i, kind: "touch", x: 150 + i * 70, y: 600, dt: i === 0 ? (o.firstGap ?? 16) : (o.gap ?? 25) });
  for (let i = 0; i < n; i++) fire("pointerup", { id: 50 + i, kind: "touch", x: 150 + i * 70, y: 600, dt: i === 0 ? (o.hold ?? 70) : 10 });
};

describe("tap gestures through the real viewport", () => {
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
    db.setDbName("tap-gestures-test");
    const store = await import("../src/state/store");
    settingsStore = store.settingsStore;
    DEFAULT_SETTINGS = store.DEFAULT_SETTINGS;
    tools = (await import("../src/editor/tools")).tools;
    const repo = await import("../src/storage/repo");
    const doc = await repo.createDoc({ title: "Taps", pages: 1 });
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
    session.setItems(session.orderedPages()[0].id, [], "reset");
    vp.zoom = 1;
    vp.sx = 0;
    vp.sy = 0;
    vp.action = null;
    vp.pointers.clear();
    t += 60_000;
  });

  const twoStrokes = () => {
    penStroke(200);
    t += 3000;
    penStroke(300);
    expect(items()).toHaveLength(2);
    t += TAP.afterPenMs + 200; // well past the pen
  };

  it("two-finger tap undoes the last stroke, three-finger tap redoes it", () => {
    twoStrokes();
    tap(2);
    expect(items()).toHaveLength(1);
    t += 800;
    tap(3);
    expect(items()).toHaveLength(2);
  });

  it("one finger, or four fingers, change nothing", () => {
    twoStrokes();
    tap(1);
    expect(items()).toHaveLength(2);
    t += 800;
    tap(4);
    expect(items()).toHaveLength(2);
  });

  it("with Tap to undo and redo switched off, nothing happens", () => {
    settingsStore.set({ ...settingsStore.get(), tapGestures: false });
    twoStrokes();
    tap(2);
    expect(items()).toHaveLength(2);
  });

  it("two fingers landing 400 ms apart (a resting palm, then a finger) do nothing", () => {
    twoStrokes();
    tap(2, { gap: 400, hold: 20 });
    expect(items()).toHaveLength(2);
  });

  it("a two-finger tap right after writing (< 600 ms) does nothing", () => {
    penStroke(200);
    t += 3000;
    penStroke(300);
    tap(2, { firstGap: 200 });
    expect(items()).toHaveLength(2);
  });

  it("a slow two-finger press does nothing", () => {
    twoStrokes();
    tap(2, { hold: 600 });
    expect(items()).toHaveLength(2);
  });
});
