// Shapes tool on a tablet: snapping (no Shift key), tap-to-place, and the light fill.
import { describe, expect, it } from "vitest";
import { snapDrag, tapBox } from "../src/engine/shapes";
import { shapeFill } from "../src/editor/tools";

describe("shape snapping", () => {
  it("a nearly flat line snaps flat, a nearly diagonal one to 45 degrees", () => {
    const flat = snapDrag("line", 0, 0, 100, 5); // ~2.9 degrees
    expect(flat.y1).toBeCloseTo(0, 5);
    expect(flat.x1).toBeCloseTo(Math.hypot(100, 5), 5);
    const diag = snapDrag("arrow", 0, 0, 100, 96);
    expect(diag.x1).toBeCloseTo(diag.y1, 5);
  });
  it("a clearly sloped line is left alone", () => {
    expect(snapDrag("line", 0, 0, 100, 30)).toEqual({ x1: 100, y1: 30 });
  });
  it("a nearly square box becomes square, a nearly round ellipse a circle, in any drag direction", () => {
    const sq = snapDrag("rectangle", 50, 50, 150, 142);
    expect(Math.abs(sq.x1 - 50)).toBeCloseTo(Math.abs(sq.y1 - 50), 5);
    const c = snapDrag("ellipse", 50, 50, -50, -44);
    expect(c.x1 - 50).toBeCloseTo(c.y1 - 50, 5);
    expect(c.x1).toBeLessThan(50);
  });
  it("a clearly oblong box is left alone", () => {
    expect(snapDrag("rectangle", 0, 0, 200, 100)).toEqual({ x1: 200, y1: 100 });
  });
});

describe("tap to place", () => {
  it("a tap gives a standard-size shape centred on the tap", () => {
    const b = tapBox("rectangle", 300, 200);
    expect((b.x0 + b.x1) / 2).toBe(300);
    expect((b.y0 + b.y1) / 2).toBe(200);
    expect(b.x1 - b.x0).toBe(90);
    expect(b.y1 - b.y0).toBe(90);
    const line = tapBox("line", 300, 200);
    expect(line.y0).toBe(line.y1);
  });
});

describe("shape fill", () => {
  it("is the outline colour at about 20% opacity", () => {
    expect(shapeFill("#2f6fd6")).toBe("#2f6fd633");
    expect(shapeFill("not a colour")).toMatch(/^#[0-9a-f]{8}$/i);
  });
});

describe("shape stroke opacity", () => {
  it("drawStroke applies a shape's opacity (graph grid is faint) and keeps full strength otherwise", async () => {
    class FakePath {
      moveTo() {}
      lineTo() {}
      closePath() {}
      addPath() {}
      rect() {}
      arc() {}
      bezierCurveTo() {}
      quadraticCurveTo() {}
    }
    (globalThis as any).Path2D ??= FakePath;
    const { drawStroke } = await import("../src/engine/render");
    const run = (opacity: number | undefined, alpha?: number) => {
      const seen: number[] = [];
      const ctx: any = {
        globalAlpha: 1,
        save() {},
        restore() {},
        setLineDash() {},
        fill() {
          seen.push(ctx.globalAlpha);
        },
        stroke() {
          seen.push(ctx.globalAlpha);
        },
      };
      drawStroke(ctx, { id: "s", kind: "stroke", pen: "ballpoint", color: "#000000", width: 1, pts: [0, 0, 0.5, 100, 0, 0.5], shape: true, opacity } as any, true, alpha);
      return seen;
    };
    expect(run(0.16)).toEqual([0.16]);
    expect(run(0.5, 0.5)).toEqual([0.25]);
    expect(run(undefined)).toEqual([1]);
  });
});
