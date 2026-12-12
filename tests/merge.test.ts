// Pure three-way merge of a notebook edited on two devices.
import { describe, expect, it } from "vitest";
import { mergeNotebook, type NotebookVersion } from "../src/model/merge";
import type { Doc, Item, Page } from "../src/model/types";

const t = (id: string, text: string, x = 0) => ({ id, kind: "text", x, y: 0, w: 10, h: 10, text }) as Item;
const page = (id: string, items: Item[]): Page => ({ id, docId: "d", w: 595, h: 842, bg: { type: "template", template: "blank" } as any, items, updated: 1 });
function version(pages: Page[], doc: Partial<Doc> = {}): NotebookVersion {
  return { doc: { id: "d", title: "T", pageIds: pages.map((p) => p.id), bookmarks: [], outline: [], rev: 1, ...doc } as Doc, pages };
}
const ids = (v: NotebookVersion) => v.pages.map((p) => p.items.map((i) => i.id));

describe("mergeNotebook", () => {
  const a = t("a", "a"), b = t("b", "b");
  const base = () => version([page("p1", [a, b])]);

  it("keeps items added on either side", () => {
    const mine = version([page("p1", [a, b, t("m", "m")])]);
    const theirs = version([page("p1", [a, b, t("r", "r")])]);
    const out = mergeNotebook(base(), mine, theirs);
    expect(ids(out)[0].sort()).toEqual(["a", "b", "m", "r"]);
  });

  it("returns the other side when only one changed", () => {
    const theirs = version([page("p1", [a, b, t("r", "r")])]);
    expect(ids(mergeNotebook(base(), base(), theirs))).toEqual([["a", "b", "r"]]);
    expect(ids(mergeNotebook(base(), theirs, base()))).toEqual([["a", "b", "r"]]);
  });

  it("a deletion wins over an untouched item, but not over a changed one", () => {
    const mine = version([page("p1", [b])]); // deleted a
    const theirs = version([page("p1", [{ ...a, x: 50 } as Item, b])]); // moved a
    expect(ids(mergeNotebook(base(), mine, theirs))).toEqual([["a", "b"]].map((x) => x));
    const theirs2 = version([page("p1", [a, b, t("c", "c")])]);
    expect(ids(mergeNotebook(base(), mine, theirs2))).toEqual([["b", "c"]]);
  });

  it("both deleting the same item deletes it", () => {
    const m = version([page("p1", [b])]);
    expect(ids(mergeNotebook(base(), m, m))).toEqual([["b"]]);
  });

  it("an item changed on both sides keeps this device's version", () => {
    const mine = version([page("p1", [{ ...a, text: "mine" } as Item, b])]);
    const theirs = version([page("p1", [{ ...a, text: "theirs" } as Item, b])]);
    expect((mergeNotebook(base(), mine, theirs).pages[0].items[0] as any).text).toBe("mine");
  });

  it("is not fooled by a different key order in the same item", () => {
    const reordered = { text: "a", h: 10, w: 10, y: 0, x: 0, kind: "text", id: "a" } as Item;
    const mine = version([page("p1", [b])]);
    const theirs = version([page("p1", [reordered, b])]);
    expect(ids(mergeNotebook(base(), mine, theirs))).toEqual([["b"]]);
  });

  it("keeps pages added on both sides, original order first", () => {
    const mine = version([page("p1", [a, b]), page("pm", [t("im", "im")])]);
    const theirs = version([page("p1", [a, b]), page("pt", [t("it", "it")])]);
    const out = mergeNotebook(base(), mine, theirs);
    expect(out.doc.pageIds[0]).toBe("p1");
    expect([...out.doc.pageIds].sort()).toEqual(["p1", "pm", "pt"]);
    expect(out.pages.map((p) => p.id)).toEqual(out.doc.pageIds);
  });

  it("a deleted page stays if the other side wrote on it, goes if not", () => {
    const b2 = version([page("p1", [a, b]), page("p2", [t("x", "x")])]);
    const mine = version([page("p1", [a, b])]); // deleted p2
    const theirsEdited = version([page("p1", [a, b]), page("p2", [t("x", "x"), t("y", "y")])]);
    const kept = mergeNotebook(b2, mine, theirsEdited);
    expect(kept.doc.pageIds).toEqual(["p1", "p2"]);
    expect(ids(kept)[1]).toEqual(["x", "y"]);
    const theirsSame = version([page("p1", [a, b, t("n", "n")]), page("p2", [t("x", "x")])]);
    const gone = mergeNotebook(b2, mine, theirsSame);
    expect(gone.doc.pageIds).toEqual(["p1"]);
    expect(ids(gone)).toEqual([["a", "b", "n"]]);
  });

  it("the other side's deletion of a page I wrote on keeps my page", () => {
    const b2 = version([page("p1", [a, b]), page("p2", [t("x", "x")])]);
    const mine = version([page("p1", [a, b]), page("p2", [t("x", "x"), t("y", "y")])]);
    const theirs = version([page("p1", [a, b])]);
    const out = mergeNotebook(b2, mine, theirs);
    expect(out.doc.pageIds).toEqual(["p1", "p2"]);
    expect(ids(out)[1]).toEqual(["x", "y"]);
  });

  it("merges document fields: a title changed on one side applies, on both sides mine wins", () => {
    expect(mergeNotebook(base(), version(base().pages), version(base().pages, { title: "Theirs" })).doc.title).toBe("Theirs");
    expect(mergeNotebook(base(), version(base().pages, { title: "Mine" }), version(base().pages)).doc.title).toBe("Mine");
    expect(mergeNotebook(base(), version(base().pages, { title: "Mine" }), version(base().pages, { title: "Theirs" })).doc.title).toBe("Mine");
  });

  it("bookmarks and outline entries for removed pages are dropped", () => {
    const b2 = version([page("p1", [a]), page("p2", [b])], { bookmarks: ["p2"], outline: [{ id: "o", title: "t", pageId: "p2" } as any] });
    const mine = version([page("p1", [a])], { bookmarks: [], outline: [] });
    const out = mergeNotebook(b2, mine, version([page("p1", [a]), page("p2", [b])], { bookmarks: ["p2"], outline: b2.doc.outline }));
    expect(out.doc.pageIds).toEqual(["p1"]);
    expect(out.doc.bookmarks).toEqual([]);
    expect(out.doc.outline).toEqual([]);
  });

  it("merging a version with itself changes nothing", () => {
    const out = mergeNotebook(base(), base(), base());
    expect(ids(out)).toEqual([["a", "b"]]);
    expect(out.doc.pageIds).toEqual(["p1"]);
  });

  it("does not mutate its inputs", () => {
    const bs = base(), m = version([page("p1", [a, t("m", "m")])]), th = version([page("p1", [a, b, t("r", "r")])]);
    const snap = JSON.stringify([bs, m, th]);
    mergeNotebook(bs, m, th);
    expect(JSON.stringify([bs, m, th])).toBe(snap);
  });
});
