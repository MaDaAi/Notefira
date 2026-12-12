// Undo and redo only touch this device's own changes: work that arrived from
// another device (through sync, reloaded from storage) is never undone.
import "fake-indexeddb/auto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDB, setDbName } from "../src/storage/db";
import * as repo from "../src/storage/repo";
import { DocSession } from "../src/editor/session";
import type { Item } from "../src/model/types";

beforeAll(() => setDbName(`undo-merge-${Math.random().toString(36).slice(2)}`));
afterAll(() => closeDB());

const text = (id: string, t: string) => ({ id, kind: "text", x: 0, y: 0, w: 10, h: 10, text: t }) as Item;

async function open(title = "Undo") {
  const d = await repo.createDoc({ title });
  const doc = (await repo.getDoc(d.id))!;
  return { id: d.id, page: d.pageIds[0], s: new DocSession(doc, await repo.loadPages(doc)) };
}
const ids = (s: DocSession, page: string) => s.pages.get(page)!.items.map((i) => i.id);

/** What another device's sync does: write straight to storage, then the open editor reloads. */
async function remote(s: DocSession, docId: string, fn: (pageIds: string[], pages: Map<string, any>) => { pageIds?: string[]; pages: any[]; removed?: string[] }) {
  await s.flush();
  const d = (await repo.getDoc(docId))!;
  const { pages } = await repo.loadPages(d);
  const r = fn(d.pageIds, pages);
  await repo.savePages({ ...d, pageIds: r.pageIds ?? d.pageIds }, r.pages, r.removed ?? []);
  await s.reloadFromStorage();
}

describe("undo/redo with changes from another device", () => {
  it("undo removes only my stroke; the other device's stroke stays, and redo brings mine back", async () => {
    const { id, page, s } = await open();
    s.addItems(page, [text("A", "mine")]);
    await remote(s, id, (_ids, pages) => {
      const p = pages.get(page);
      return { pages: [{ ...p, items: [...p.items, text("B", "theirs")] }] };
    });
    expect(ids(s, page)).toEqual(["A", "B"]);
    expect(s.canUndo).toBe(true);
    s.undo();
    expect(ids(s, page)).toEqual(["B"]);
    expect(s.canRedo).toBe(true);
    s.redo();
    expect(ids(s, page).sort()).toEqual(["A", "B"]);
    await s.flush();
    const stored = await repo.loadPages((await repo.getDoc(id))!);
    expect(stored.pages.get(page)!.items.map((i) => i.id).sort()).toEqual(["A", "B"]);
  });

  it("undoing an erase after a remote add brings the erased item back without removing the remote one", async () => {
    const { id, page, s } = await open();
    s.addItems(page, [text("A", "a"), text("X", "x")]);
    await s.flush();
    s.removeItems(page, new Set(["X"]));
    await remote(s, id, (_ids, pages) => {
      const p = pages.get(page);
      return { pages: [{ ...p, items: [...p.items, text("B", "theirs")] }] };
    });
    expect(ids(s, page).sort()).toEqual(["A", "B"]);
    s.undo();
    expect(ids(s, page).sort()).toEqual(["A", "B", "X"]);
    s.redo();
    expect(ids(s, page).sort()).toEqual(["A", "B"]);
  });

  it("undo of 'Add page' keeps a page another device added meanwhile (and redo restores mine)", async () => {
    const { id, page, s } = await open();
    const mine = s.insertPage(1);
    await remote(s, id, (pageIds) => {
      const theirs = { id: "remote-page", docId: id, w: 595, h: 842, bg: s.doc.defaultBg, items: [text("T", "theirs")], updated: Date.now() };
      return { pageIds: [...pageIds, theirs.id], pages: [theirs] };
    });
    expect([...s.doc.pageIds].sort()).toEqual([page, mine.id, "remote-page"].sort());
    s.undo();
    expect(s.doc.pageIds).toContain("remote-page");
    expect(s.doc.pageIds).toContain(page);
    expect(s.doc.pageIds).not.toContain(mine.id);
    expect(s.pages.get("remote-page")!.items.map((i) => i.id)).toEqual(["T"]);
    s.redo();
    expect([...s.doc.pageIds].sort()).toEqual([page, mine.id, "remote-page"].sort());
    await s.flush();
    expect([...(await repo.getDoc(id))!.pageIds].sort()).toEqual([page, mine.id, "remote-page"].sort());
  });

  it("undo of a page I deleted does not remove a page the other device added", async () => {
    const { id, page, s } = await open();
    const second = s.insertPage(1);
    await s.flush();
    s.deletePages([second.id]);
    await remote(s, id, (pageIds) => {
      const theirs = { id: "remote-page", docId: id, w: 595, h: 842, bg: s.doc.defaultBg, items: [], updated: Date.now() };
      return { pageIds: [...pageIds, theirs.id], pages: [theirs] };
    });
    expect([...s.doc.pageIds].sort()).toEqual([page, "remote-page"].sort());
    s.undo();
    expect([...s.doc.pageIds].sort()).toEqual([page, second.id, "remote-page"].sort());
  });

  it("history survives a reload; steps on a page deleted elsewhere are dropped", async () => {
    const { id, page, s } = await open();
    const second = s.insertPage(1);
    s.addItems(second.id, [text("S", "on second")]);
    s.addItems(page, [text("A", "a")]);
    await remote(s, id, (pageIds) => ({ pageIds: pageIds.filter((x) => x !== second.id), pages: [], removed: [second.id] }));
    expect(s.doc.pageIds).toEqual([page]);
    expect(s.canUndo).toBe(true);
    s.undo(); // my "A"
    expect(ids(s, page)).toEqual([]);
    // the remaining steps belong to the deleted page and are gone, not crashing
    while (s.canUndo) s.undo();
    expect(s.doc.pageIds).toEqual([page]);
  });

  it("with no remote change, undo and redo restore the exact item order", async () => {
    const { page, s } = await open();
    s.addItems(page, [text("1", "1"), text("2", "2"), text("3", "3")]);
    const order = ids(s, page);
    s.removeItems(page, new Set(["2"]));
    expect(ids(s, page)).toEqual(["1", "3"]);
    s.undo();
    expect(ids(s, page)).toEqual(order);
    s.redo();
    expect(ids(s, page)).toEqual(["1", "3"]);
    s.undo();
    s.undo();
    expect(ids(s, page)).toEqual([]);
    s.redo();
    expect(ids(s, page)).toEqual(order);
  });

  it("a reload with nothing new keeps the same history and content", async () => {
    const { page, s } = await open();
    s.addItems(page, [text("A", "a")]);
    await s.flush();
    await s.reloadFromStorage();
    expect(s.canUndo).toBe(true);
    s.undo();
    expect(ids(s, page)).toEqual([]);
    s.redo();
    expect(ids(s, page)).toEqual(["A"]);
  });
});
