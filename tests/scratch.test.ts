import "fake-indexeddb/auto";
import { afterAll, beforeEach, expect, it } from "vitest";
import { closeDB, setDbName } from "../src/storage/db";
import * as repo from "../src/storage/repo";
import { searchAll } from "../src/services/search";
import { railSyncText } from "../src/screens/library/SyncBadge";

afterAll(() => closeDB());
beforeEach(async () => {
  await closeDB();
  setDbName(`scratch-${Date.now()}-${Math.random()}`);
});

const draw = async (id: string) => {
  const doc = (await repo.getDoc(id))!;
  const page = (await repo.loadPages(doc)).pages.get(doc.pageIds[0])!;
  await repo.savePages(doc, [{ ...page, items: [{ id: "s1", kind: "stroke", t0: 0, t1: 0, pen: "ballpoint", color: "#000", width: 2, pts: [0, 0, 0.5, 10, 10, 0.5] } as any] }]);
};

it("a new scratch pad is an unsaved, device-only draft with a blank first page", async () => {
  const pad = await repo.createScratch();
  const stored = (await repo.getDoc(pad.id))!;
  expect(stored.scratch).toBe("draft");
  expect(stored.localOnly).toBe(true);
  expect(await repo.scratchHasContent(stored)).toBe(false);
  await draw(pad.id);
  expect(await repo.scratchHasContent((await repo.getDoc(pad.id))!)).toBe(true);
});

it("unsaved scratch pads are removed at the next start; saved ones stay", async () => {
  const draft = await repo.createScratch();
  const kept = await repo.createScratch();
  await draw(kept.id);
  expect(await repo.saveScratch(kept.id)).toBe(true);
  await repo.purgeDraftScratches();
  expect(await repo.getDoc(draft.id)).toBeUndefined();
  expect((await repo.getDoc(kept.id))?.scratch).toBe("saved");
});

it("the editor saving an older copy never turns a saved scratch pad back into a draft", async () => {
  const pad = await repo.createScratch();
  const editorCopy = (await repo.getDoc(pad.id))!;
  await repo.saveScratch(pad.id);
  await repo.saveDoc({ ...editorCopy, title: "Scratch pad" });
  expect((await repo.getDoc(pad.id))?.scratch).toBe("saved");
});

it("scratch pads never show up in search", async () => {
  const pad = await repo.createScratch();
  await repo.saveScratch(pad.id);
  await repo.createDoc({ title: "Scratch pad ideas" });
  const hits = await searchAll("scratch pad");
  expect(hits.map((h) => h.docId)).not.toContain(pad.id);
  expect(hits.length).toBe(1);
});

it("the rail shows a short sync word", () => {
  expect(railSyncText("idle", false, false, null).word).toBe("Sync off");
  expect(railSyncText("idle", true, false, Date.now()).word).toBe("Synced");
  expect(railSyncText("offline", true, false, null)).toMatchObject({ word: "Offline", tone: "warn" });
  expect(railSyncText("idle", true, true, null).word).toBe("Reconnect");
});

import { DocSession } from "../src/editor/session";
import { cropPageToContent, itemBounds } from "../src/engine/geometry";

it("growing the endless canvas to the left and up keeps drawings and undo in step", async () => {
  const pad = await repo.createScratch({ w: 3000, h: 3000 });
  const doc = (await repo.getDoc(pad.id))!;
  const s = new DocSession(doc, await repo.loadPages(doc));
  const pid = doc.pageIds[0];
  const stroke = { id: "a", kind: "stroke", t0: 0, t1: 0, pen: "ballpoint", color: "#000", width: 2, pts: [100, 100, 0.5, 200, 150, 0.5] } as any;
  s.addItems(pid, [stroke], "Draw");
  s.extendPage(pid, { left: 2000, top: 1000, right: 0, bottom: 500 });
  const p = s.page(pid)!;
  expect([p.w, p.h]).toEqual([5000, 4500]);
  expect(itemBounds(p.items[0]).x).toBeCloseTo(itemBounds(stroke).x + 2000);
  s.undo();
  expect(s.page(pid)!.items).toEqual([]);
  s.redo();
  // redo puts the stroke back where it now is on the grown canvas, not at its old spot
  expect(itemBounds(s.page(pid)!.items[0]).y).toBeCloseTo(itemBounds(stroke).y + 1000);
});

it("a scratch pad's preview is cropped to what's drawn", () => {
  const page = { id: "p", docId: "d", w: 9000, h: 9000, bg: { type: "template", template: "blank", paper: "#141414" }, items: [{ id: "a", kind: "stroke", t0: 0, t1: 0, pen: "ballpoint", color: "#fff", width: 2, pts: [5000, 5000, 0.5, 5600, 5300, 0.5] }], updated: 1 } as any;
  const c = cropPageToContent(page);
  expect(c.w).toBeLessThan(800);
  const b = itemBounds(c.items[0]);
  expect(b.x).toBeGreaterThan(0);
  expect(b.x + b.w).toBeLessThan(c.w);
  expect((c.bg as any).paper).toBe("#141414");
});

import { tools, matchInkToPaper } from "../src/editor/tools";
it("the default pen turns white on a black pad and black again on white paper; picked colours stay", () => {
  tools.set({ pen: { ...tools.get().pen, color: "#130d0c" } });
  matchInkToPaper("#141414");
  expect(tools.get().pen.color).toBe("#ffffff");
  matchInkToPaper("#ffffff");
  expect(tools.get().pen.color).toBe("#111111");
  tools.set({ pen: { ...tools.get().pen, color: "#2878ff" } });
  matchInkToPaper("#141414");
  expect(tools.get().pen.color).toBe("#2878ff");
});
