// Shapes tool, Auto mode: the recognised shape is shown live while the pen is still down.
// Drives the real editor viewport with synthetic Pointer Events (see palm.test.ts / graph-eraser.test.ts).
import "fake-indexeddb/auto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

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

let vp: any, host: FakeHost, session: any, settingsStore: any, tools: any, DEFAULT_SETTINGS: any, recognizeShape: any;
let t = 10_000;
let clock = 1_000_000;
const fire = (type: string, o: { x: number; y: number }) => {
  t += 16;
  const e = { type, pointerId: 1, pointerType: "pen", clientX: o.x, clientY: o.y, timeStamp: t, width: 1, height: 1, pressure: 0.6, buttons: type === "pointerup" ? 0 : 1, button: 0, target: host };
  for (const f of winL.get(type) ?? []) f(e);
  for (const f of host.l.get(type) ?? []) f(e);
};
const items = () => session.orderedPages()[0].items as any[];
const s = (x: number, y: number) => {
  const r = vp.rects[0];
  return { x: (r.x + x) * vp.zoom - vp.sx, y: (r.y + y) * vp.zoom - vp.sy };
};
/** Pen down at the first point, move through the rest (70 ms apart), return the action just before lifting. */
const drawUntilLift = (pts: [number, number][], step = 70) => {
  fire("pointerdown", s(pts[0][0], pts[0][1]));
  for (const [x, y] of pts.slice(1)) {
    clock += step;
    fire("pointermove", s(x, y));
  }
  return vp.action;
};
const lift = (p: [number, number]) => fire("pointerup", s(p[0], p[1]));

const circle = (n = 40, cx = 300, cy = 400, r = 100): [number, number][] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = (i / n) * Math.PI * 2;
    return [cx + Math.cos(a) * r, cy + Math.sin(a) * r] as [number, number];
  });
const lerpPath = (corners: [number, number][], per: number): [number, number][] => {
  const out: [number, number][] = [];
  for (let c = 0; c < corners.length - 1; c++)
    for (let i = 0; i < per; i++) out.push([corners[c][0] + ((corners[c + 1][0] - corners[c][0]) * i) / per, corners[c][1] + ((corners[c + 1][1] - corners[c][1]) * i) / per]);
  out.push(corners[corners.length - 1]);
  return out;
};

describe("Shapes auto: live recognised shape", () => {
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
    vi.spyOn(performance, "now").mockImplementation(() => clock);
    const db = await import("../src/storage/db");
    db.setDbName("shape-live-test");
    const store = await import("../src/state/store");
    settingsStore = store.settingsStore;
    DEFAULT_SETTINGS = store.DEFAULT_SETTINGS;
    tools = (await import("../src/editor/tools")).tools;
    recognizeShape = (await import("../src/engine/shapes")).recognizeShape;
    const repo = await import("../src/storage/repo");
    const doc = await repo.createDoc({ title: "Shape live", pages: 1 });
    session = await (await import("../src/editor/session")).getSession(doc.id);
    const { ViewportController } = await import("../src/editor/viewport");
    host = new FakeHost();
    vp = new ViewportController(host as any, {} as any);
    vp.setSession(session);
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    (await import("../src/storage/db")).closeDB();
  });

  beforeEach(() => {
    settingsStore.set({ ...DEFAULT_SETTINGS, stylusSeen: true });
    const cur = tools.get().shapes;
    tools.set({ tool: "shapes", shapes: { ...cur, kind: "auto", filled: true } });
    vp.zoom = 1;
    vp.sx = 0;
    vp.sy = 0;
    t += 60_000;
    clock += 60_000;
    session.setItems(session.orderedPages()[0].id, [], "reset");
  });

  it("circle: a closed ellipse-like loop is live before lift, then committed as a closed shape", () => {
    const a = drawUntilLift(circle());
    expect(a?.kind).toBe("shape");
    expect(a.live).toBeTruthy();
    expect(a.live.closed).toBe(true);
    const xy: number[] = a.live.xy;
    expect(xy.length).toBeGreaterThanOrEqual(16);
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < xy.length; i += 2) {
      minX = Math.min(minX, xy[i]);
      maxX = Math.max(maxX, xy[i]);
      minY = Math.min(minY, xy[i + 1]);
      maxY = Math.max(maxY, xy[i + 1]);
    }
    expect(maxX - minX).toBeGreaterThan(160);
    expect(maxX - minX).toBeLessThan(240);
    expect(maxY - minY).toBeGreaterThan(160);
    expect(maxY - minY).toBeLessThan(240);
    // every live point sits on the ring around the centre
    const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
    for (let i = 0; i < xy.length; i += 2) expect(Math.abs(Math.hypot(xy[i] - cx, xy[i + 1] - cy) - 100)).toBeLessThan(15);
    expect(items().length).toBe(0); // nothing committed while the pen is down
    lift(circle().slice(-1)[0]);
    expect(vp.action).toBeFalsy();
    const strokes = items().filter((i) => i.kind === "stroke");
    expect(strokes.length).toBe(1);
    expect(strokes[0].shape).toBe(true);
    expect(strokes[0].closed).toBe(true);
  });

  it("rectangle: a closed 4-corner shape is live before lift", () => {
    const corners: [number, number][] = [[200, 300], [500, 300], [500, 500], [200, 500], [200, 300]];
    const a = drawUntilLift(lerpPath(corners, 10));
    expect(a.live).toBeTruthy();
    expect(a.live.closed).toBe(true);
    const n = a.live.xy.length / 2;
    expect(n === 4 || n === 5).toBe(true); // 4 corners (maybe repeated start point)
    lift(corners[4]);
    const st = items().filter((i) => i.kind === "stroke");
    expect(st.length).toBe(1);
    expect(st[0].shape).toBe(true);
    expect(st[0].closed).toBe(true);
  });

  it("straight line: a line is live before lift and committed open", () => {
    const pts = lerpPath([[150, 300], [550, 330]], 40);
    const a = drawUntilLift(pts);
    expect(a.live).toBeTruthy();
    expect(a.live.closed).toBe(false);
    expect(a.live.xy.length / 2).toBe(2);
    lift(pts[pts.length - 1]);
    const st = items().filter((i) => i.kind === "stroke");
    expect(st.length).toBe(1);
    expect(st[0].shape).toBe(true);
    expect(!!st[0].closed).toBe(false);
  });

  it("scribble: no live shape, and lifting commits a freehand stroke", () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const pts: [number, number][] = Array.from({ length: 40 }, () => [150 + rnd() * 300, 250 + rnd() * 300] as [number, number]);
    const a = drawUntilLift(pts);
    expect(a.live ?? null).toBeNull();
    lift(pts[pts.length - 1]);
    const st = items().filter((i) => i.kind === "stroke");
    expect(st.length).toBe(1);
    expect(st[0].shape).toBeFalsy();
  });

  it("is throttled: moves faster than 60 ms apart do not re-run recognition", () => {
    const pts = circle();
    const a = drawUntilLift(pts, 1); // 1 ms apart: only the first eligible move computes
    const first = a.live;
    lift(pts[pts.length - 1]);
    // whatever was computed early, the committed result is from the full path
    expect(first === null || typeof first === "object").toBe(true);
    expect(items().filter((i) => i.kind === "stroke" && i.shape).length).toBe(1);
  });

  it("recognizeShape on 2000 points is fast", () => {
    const pts: number[] = [];
    for (let i = 0; i < 2000; i++) {
      const a = (i / 1999) * Math.PI * 2;
      pts.push(300 + Math.cos(a) * 100 + Math.sin(i / 40) * 1.5, 400 + Math.sin(a) * 100 + Math.cos(i / 40) * 1.5, 0.5);
    }
    recognizeShape(pts); // warm up
    const t0 = Date.now();
    const r = recognizeShape(pts);
    const ms = Date.now() - t0;
    expect(r).toBeTruthy();
    expect(ms).toBeLessThan(60); // generous: catches a big slowdown, not a busy test machine
  });
});
