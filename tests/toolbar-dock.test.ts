import { beforeAll, describe, expect, it } from "vitest";
import toolbar from "../src/editor/Toolbar.tsx?raw";
import common from "../src/ui/common.tsx?raw";

// CSS is stubbed out by vitest's ?raw import, so read it from disk (tests run from the repo root).
let css = "";
beforeAll(async () => {
  const fs: any = await import("node:fs" as string);
  css = fs.readFileSync("src/styles/editor.css", "utf8");
});

/** The first `.drawing-dock { ... }` block that sets a position. */
function dockBlock() {
  const m = [...css.matchAll(/\.drawing-dock\s*\{([^}]*)\}/g)].map((x) => x[1]).find((b) => /position:\s*absolute/.test(b));
  expect(m).toBeTruthy();
  return m as string;
}

describe("options bar (drawing dock) on touch screens", () => {
  it("sits above the narrow-screen page sidebar and side panel (both z-index 8)", () => {
    const z = Number(/z-index:\s*(\d+)/.exec(dockBlock())?.[1]);
    const overlays = [...css.matchAll(/\.(?:page-side|side-panel)\s*\{[^}]*?z-index:\s*(\d+)/g)].map((m) => Number(m[1]));
    expect(overlays.length).toBeGreaterThan(0);
    for (const o of overlays) expect(z).toBeGreaterThan(o);
    expect(z).toBeLessThan(60); // popovers and menus (.menu) stay on top
  });

  it("only lets sideways swipes scroll the bar, so taps always reach its buttons", () => {
    const b = dockBlock();
    expect(b).toMatch(/touch-action:\s*pan-x/);
    expect(b).toMatch(/overflow-y:\s*hidden/);
  });

  it("does not lift buttons on hover where there is no hover (iPad taps)", () => {
    const outsideMedia = css.replace(/@media \(hover: hover\)\s*\{[^}]*\}\s*\}/g, "");
    expect(outsideMedia).not.toMatch(/\.tool-btn:hover\s*\{[^}]*transform/);
    expect(css).toMatch(/@media \(hover: hover\)\s*\{\s*\.tool-btn:hover\s*\{\s*transform/);
  });

  it("a tap on a popover's own control toggles it instead of close-then-reopen", () => {
    expect(common).toMatch(/e\.clientX >= anchor\.left && e\.clientX <= anchor\.right/);
    expect(toolbar).toMatch(/const togglePop = /);
    expect(toolbar).not.toMatch(/setPop\(\{ anchor:/);
  });
});
