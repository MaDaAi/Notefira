// Scratch pads: quick throwaway pages that use the full notebook editor.
// A new pad is a "draft": it is deleted when it is closed unless the user saves it (Save button, or the prompt on close).
import * as repo from "../storage/repo";
import { app, closeTab, goLibrary, openDoc, toast, type Section } from "../state/store";
import { choiceDialog, confirmDialog } from "../ui/common";
import { templateBg } from "../model/templates";
import { flushAll, releaseSession } from "../editor/session";
import type { Doc, ID } from "../model/types";

const PAPER_KEY = "notefira-scratch-paper";
const PAPER = { white: "#ffffff", black: "#141414" } as const;

/** A new endless scratch pad, after asking for a white or black background (the last choice is the default). */
export async function newScratch() {
  let last: keyof typeof PAPER = "white";
  try {
    if (localStorage.getItem(PAPER_KEY) === "black") last = "black";
  } catch {
    /* private mode */
  }
  const other = last === "white" ? "black" : "white";
  const choice = (k: keyof typeof PAPER, primary: boolean) => ({ label: k === "white" ? "White" : "Black", value: k, swatch: PAPER[k], style: primary ? ("primary" as const) : undefined });
  const pick = (await choiceDialog("New scratch pad", "An endless blank canvas for quick notes. It isn't kept unless you save it.", [choice(other, false), choice(last, true)])) as keyof typeof PAPER | null;
  if (!pick) return;
  try {
    localStorage.setItem(PAPER_KEY, pick);
  } catch {
    /* private mode */
  }
  const pad = await repo.createScratch({ bg: templateBg("blank", PAPER[pick]), w: 3000, h: 3000 });
  openDoc(pad.id);
}

/** Open a saved scratch pad. */
export function openPad(d: Doc) {
  openDoc(d.id);
}

/** Scratch rail button: a blank pad straight away, or the saved pads when there are any. */
export async function openScratch() {
  const saved = (await repo.listDocs()).some((d) => d.scratch === "saved");
  if (saved) goLibrary("scratch");
  else await newScratch();
}

async function discard(id: ID) {
  closeTab(id);
  await releaseSession(id);
  await repo.purgeDoc(id);
}

/**
 * Close a scratch pad's tab. An unsaved pad with something on it asks first; an empty one just goes.
 * Returns false when the user cancelled (the pad stays open).
 */
export async function closeScratch(id: ID): Promise<boolean> {
  await flushAll();
  const d = await repo.getDoc(id);
  if (!d?.scratch) return true;
  if (d.scratch === "draft") {
    if (await repo.scratchHasContent(d)) {
      const answer = await choiceDialog("Save this scratch pad?", "If you don't save it, it's gone once you close it.", [
        { label: "Don't save", value: "discard", style: "danger" },
        { label: "Save", value: "save", style: "primary" },
      ]);
      if (answer === null) return false;
      if (answer === "discard") {
        await discard(id);
        return true;
      }
      await repo.saveScratch(id);
      toast("Scratch pad saved", "success");
    } else {
      await discard(id);
      return true;
    }
  }
  closeTab(id);
  await releaseSession(id);
  return true;
}

/** Leave the editor for the library. Scratch pads are closed on the way (asking about unsaved ones). */
export async function leaveEditor(section?: Section) {
  const docs = await repo.listDocs();
  const pads = app.get().tabs.filter((t) => docs.find((d) => d.id === t)?.scratch);
  for (const id of pads) if (!(await closeScratch(id))) return;
  goLibrary(section);
}

export async function saveScratchNow(id: ID) {
  await flushAll();
  if (await repo.saveScratch(id)) toast("Scratch pad saved", "success");
}

export async function deleteScratch(d: Doc) {
  if (!(await confirmDialog("Delete this scratch pad?", "It's deleted from this device. This can't be undone.", "Delete", true))) return;
  if (app.get().tabs.includes(d.id)) closeTab(d.id);
  await releaseSession(d.id);
  await repo.purgeDoc(d.id);
  toast("Scratch pad deleted", "info");
}
