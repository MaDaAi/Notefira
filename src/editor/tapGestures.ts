// Finger tap gestures on the page: two fingers tapped together undo, three redo.
//
// Apple Pencil's own double-tap is only given to native iPad apps, never to web
// pages or installed web apps, so these finger taps are the way to undo fast.
//
// A tap counts only when every finger lands close together in time, barely
// moves, and lifts quickly, and the pen hasn't just been writing (a resting
// palm next to a finger must never undo anything).

export type TapAction = "undo" | "redo";

export const TAP = {
  /** Every finger must land within this long of the first. */
  landMs: 180,
  /** All fingers must be up within this long of the first landing. */
  liftMs: 350,
  /** No finger may move further than this (CSS px). */
  slop: 14,
  /** Ignore taps this soon after the pen touched the screen. */
  afterPenMs: 600,
};

interface Finger {
  x: number;
  y: number;
}

export class TapGestures {
  private fingers = new Map<number, Finger>();
  private start = 0;
  private most = 0;
  private failed = false;

  /** `penAt`: when the pen last touched the screen (timeStamp), or -Infinity. */
  down(id: number, x: number, y: number, t: number, penAt: number) {
    if (!this.fingers.size) {
      this.start = t;
      this.most = 0;
      this.failed = t - penAt < TAP.afterPenMs;
    } else if (t - this.start > TAP.landMs) this.failed = true; // a late finger: not one tap
    this.fingers.set(id, { x, y });
    this.most = Math.max(this.most, this.fingers.size);
    if (this.most > 3) this.failed = true;
  }

  move(id: number, x: number, y: number) {
    const f = this.fingers.get(id);
    if (f && Math.hypot(x - f.x, y - f.y) > TAP.slop) this.failed = true;
  }

  /** The pen came down while fingers were on the screen: that's a resting hand, not a tap. */
  pen() {
    if (this.fingers.size) this.failed = true;
  }

  /** A finger lifted (`cancel`: the system took the touch). Returns the action once the last finger is up. */
  up(id: number, t: number, cancel = false): TapAction | null {
    if (!this.fingers.delete(id)) return null;
    if (cancel) this.failed = true;
    if (this.fingers.size) return null;
    const ok = !this.failed && t - this.start <= TAP.liftMs;
    if (!ok) return null;
    return this.most === 2 ? "undo" : this.most === 3 ? "redo" : null;
  }

  /** Forget everything (page hidden, contacts lost). */
  reset() {
    this.fingers.clear();
    this.failed = false;
  }
}
