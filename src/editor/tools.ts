import { createStore } from "../state/store";
import type { PenKind, StrokeDash, TextEl, ToolId } from "../model/types";
import { kvGet, kvSet } from "../storage/db";
import { isDark } from "../model/templates";

export type GraphKind = "quadrant1" | "half" | "four" | "axes3d";
export type ShapeTool = "auto" | "line" | "arrow" | "rectangle" | "ellipse" | "triangle" | `graph-${GraphKind}`;

/** Fill colour for a filled shape: the outline colour at about 20% opacity. */
export function shapeFill(color: string): string {
  const hex = /^#([0-9a-f]{6})$/i.exec(color)?.[1];
  return hex ? `#${hex}33` : "#13131333";
}

export interface ToolState {
  tool: ToolId;
  pen: { pen: Exclude<PenKind, "highlighter">; color: string; width: number; stabilization: number; dash?: "solid" | StrokeDash };
  highlighter: { color: string; width: number; straight: boolean; opacity: number; stabilization: number };
  /** "stroke" removes whole strokes; "precision" (shown as Standard) erases generously; "exact" (Precise) cuts exactly under the eraser. */
  /** keepGrid: graph grid lines are left alone. */
  eraser: { mode: "stroke" | "precision" | "exact"; size: number; highlighterOnly: boolean; keepGrid: boolean };
  /** `filled`: closed shapes get a light fill of their colour. `graph`: settings for the graph shapes (axes run -max..max where they go negative). */
  shapes: { kind: ShapeTool; color: string; width: number; fill: string | null; filled: boolean; graph: { grid: boolean; xMax: number; yMax: number; labels: boolean; piX: boolean } };
  /** select: "touch" = anything the lasso touches (default); "enclose" = only items fully circled. */
  lasso: { mode: "freeform" | "rect"; select?: "touch" | "enclose" };
  text: Pick<TextEl, "font" | "size" | "color" | "bold" | "italic" | "underline" | "align">;
  ruler: boolean;
  zoombox: boolean;
  recentColors: string[];
}

export const tools = createStore<ToolState>({
  tool: "pen",
  pen: { pen: "ballpoint", color: "#130d0c", width: 1.8, stabilization: 0.45, dash: "solid" },
  highlighter: { color: "#ffe14d", width: 14, straight: false, opacity: 0.38, stabilization: 0.35 },
  eraser: { mode: "stroke", size: 10, highlighterOnly: false, keepGrid: true },
  shapes: { kind: "auto", color: "#130d0c", width: 1.8, fill: null, filled: true, graph: { grid: true, xMax: 10, yMax: 10, labels: true, piX: false } },
  lasso: { mode: "freeform", select: "touch" },
  text: { font: "sans", size: 16, color: "#130d0c", bold: false, italic: false, underline: false, align: "left" },
  ruler: false,
  zoombox: false,
  recentColors: [],
});

export async function loadTools() {
  const saved = await kvGet<Partial<ToolState> | null>("tools", null);
  if (saved) {
    const current = tools.get();
    tools.set({
      ...saved,
      pen: { ...current.pen, ...(saved.pen ?? {}) },
      highlighter: { ...current.highlighter, ...(saved.highlighter ?? {}) },
      eraser: { ...current.eraser, ...(saved.eraser ?? {}) },
      shapes: { ...current.shapes, ...(saved.shapes ?? {}), graph: { ...current.shapes.graph, ...(saved.shapes?.graph ?? {}) } },
      ruler: false,
      zoombox: false,
    });
  }
  let t: any;
  tools.subscribe(() => {
    clearTimeout(t);
    t = setTimeout(() => kvSet("tools", tools.get()).catch(() => {}), 500);
  });
}

export function setTool(tool: ToolId) {
  if (tool === "ruler") return tools.set((s) => ({ ruler: !s.ruler }));
  if (tool === "zoombox") return tools.set((s) => ({ zoombox: !s.zoombox }));
  tools.set({ tool });
}

/** Commands from the shared toolbar to whichever editor pane is active. */
export const editorBus = createStore<{ cmd: "image" | "elements" | "clear-page" | null; n: number }>({ cmd: null, n: 0 });
export function sendEditorCommand(cmd: "image" | "elements" | "clear-page") {
  editorBus.set((s) => ({ cmd, n: s.n + 1 }));
}

export function rememberColor(c: string) {
  tools.set((s) => ({ recentColors: [c, ...s.recentColors.filter((x) => x !== c)].slice(0, 8) }));
}

export const TOOL_LABELS: Record<ToolId, string> = {
  pen: "Pen",
  eraser: "Eraser",
  highlighter: "Highlighter",
  shapes: "Shapes",
  lasso: "Lasso",
  elements: "Elements",
  image: "Image",
  text: "Text",
  laser: "Laser pointer",
  zoombox: "Zoom window",
  ruler: "Ruler",
  hand: "Read only",
};

export const TOOL_KEYS: Partial<Record<string, ToolId>> = {
  p: "pen",
  e: "eraser",
  h: "highlighter",
  s: "shapes",
  l: "lasso",
  t: "text",
  k: "laser",
  r: "ruler",
  z: "zoombox",
  i: "image",
  v: "hand",
};

const INK_BLACK = "#111111",
  INK_WHITE = "#ffffff";
const channels = (hex: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};
/**
 * A black or white pen would vanish on paper of the same darkness (a black scratch pad, a white page):
 * swap it for the other one. Any other colour the user picked is left alone.
 */
export function matchInkToPaper(paper: string) {
  const dark = isDark(paper);
  const pen = tools.get().pen;
  const c = channels(pen.color);
  if (!c) return;
  if (dark && Math.max(...c) < 0x40) tools.set({ pen: { ...pen, color: INK_WHITE } });
  else if (!dark && Math.min(...c) > 0xe0) tools.set({ pen: { ...pen, color: INK_BLACK } });
}
