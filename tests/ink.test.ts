// Ink smoothness when writing zoomed out. SIMULATED input: a handwriting-like curve
// sampled at Apple Pencil rates with about half a screen pixel of pointer wobble.
import { describe, expect, it } from "vitest";
import { fitStroke, inkLinePoints, simplifyStroke, smoothCapture } from "../src/engine/strokes";

let seed = 11;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());

/** Loops written in screen pixels, converted to page units at `zoom`. */
function writing(zoom: number, hz: number, noise: number) {
  const clean: number[] = [],
    noisy: number[] = [];
  for (let t = 0; t < 4 * Math.PI * 2.5; t += (0.55 + 0.35 * Math.abs(Math.sin(t))) * 0.55 * (60 / hz)) {
    const sx = 20 + 6.3 * t - 5 * Math.sin(t),
      sy = 55 - 14 * Math.cos(t) - 6 * Math.sin(t * 0.21);
    clean.push(sx / zoom, sy / zoom, 0.5);
    noisy.push((sx + gauss() * noise) / zoom, (sy + gauss() * noise) / zoom, 0.5);
  }
  return { clean, noisy };
}

/** Wobble on screen: RMS of second differences of the line resampled every 1.5 screen px. */
function wobble(flat: number[], zoom: number) {
  const pts: [number, number][] = [[flat[0] * zoom, flat[1] * zoom]];
  let acc = 0;
  for (let i = 3; i < flat.length; i += 3) {
    let px = flat[i - 3] * zoom,
      py = flat[i - 2] * zoom;
    const qx = flat[i] * zoom,
      qy = flat[i + 1] * zoom;
    let seg = Math.hypot(qx - px, qy - py);
    while (acc + seg >= 1.5) {
      const u = (1.5 - acc) / seg;
      px += (qx - px) * u;
      py += (qy - py) * u;
      pts.push([px, py]);
      seg = Math.hypot(qx - px, qy - py);
      acc = 0;
    }
    acc += seg;
  }
  let s = 0;
  for (let i = 1; i < pts.length - 1; i++) s += (pts[i - 1][0] - 2 * pts[i][0] + pts[i + 1][0]) ** 2 + (pts[i - 1][1] - 2 * pts[i][1] + pts[i + 1][1]) ** 2;
  return Math.sqrt(s / (pts.length - 2));
}

describe("ink smoothing at any zoom (simulated pen input)", () => {
  it("removes pointer wobble that made zoomed-out writing look choppy", () => {
    for (const zoom of [0.5, 0.75, 1, 2]) {
      const { clean, noisy } = writing(zoom, 240, 0.6);
      const ideal = wobble(inkLinePoints(clean, 1.8), zoom);
      const before = wobble(inkLinePoints(noisy, 1.8), zoom);
      const after = wobble(inkLinePoints(smoothCapture(noisy, zoom), 1.8), zoom);
      expect(before).toBeGreaterThan(ideal * 1.8); // the old result: choppy, worst when zoomed out
      expect(after).toBeLessThan(ideal * 1.25); // close to a wobble-free line at every zoom
    }
  });

  it("works in screen space: the same hand movement gives the same result at every zoom", () => {
    const a = writing(0.5, 240, 0.6);
    seed = 11;
    const b = writing(2, 240, 0.6);
    const wa = wobble(inkLinePoints(smoothCapture(a.noisy, 0.5), 1.8), 0.5);
    const wb = wobble(inkLinePoints(smoothCapture(b.noisy, 2), 1.8), 2);
    expect(Math.abs(wa - wb)).toBeLessThan(0.08);
  });

  it("keeps letter shapes: a clean stroke barely moves, endpoints and pressure stay exact", () => {
    const { clean } = writing(1, 240, 0);
    const out = smoothCapture(clean, 1);
    let maxMove = 0;
    for (let i = 0; i < clean.length; i += 3) maxMove = Math.max(maxMove, Math.hypot(out[i] - clean[i], out[i + 1] - clean[i + 1]));
    expect(maxMove).toBeLessThan(1.2); // screen px, at the sharpest letter tips
    expect(out.slice(0, 2)).toEqual(clean.slice(0, 2));
    expect(out.slice(-3)).toEqual(clean.slice(-3));
    expect(out.filter((_, i) => i % 3 === 2)).toEqual(clean.filter((_, i) => i % 3 === 2));
  });

  it("writing zoomed out and viewing zoomed in gives one clean curve, not pixel steps and corners", () => {
    // loops written at 30% zoom with whole-pixel pointer positions (as on Windows / most browsers)
    const zoom = 0.3;
    const ideal: number[] = [],
      raw: number[] = [];
    let last = "";
    for (let t = 0; t < 4 * Math.PI * 2; t += 0.03) {
      const sx = 40 + 6 * t - 9 * Math.sin(t),
        sy = 70 - 12 * Math.cos(t);
      ideal.push(sx / zoom, sy / zoom, 0.5);
      const key = `${Math.round(sx)},${Math.round(sy)}`;
      if (key === last) continue;
      last = key;
      raw.push(Math.round(sx) / zoom, Math.round(sy) / zoom, 0.5);
    }
    const view = 4 * zoom; // later viewed 4x closer
    const idealWobble = wobble(inkLinePoints(ideal, 1.8), view);
    const before = wobble(inkLinePoints(raw, 1.8), view);
    const fitted = fitStroke(raw, zoom);
    const after = wobble(inkLinePoints(fitted, 1.8), view);
    expect(before).toBeGreaterThan(idealWobble * 3); // the staircase you saw
    expect(after).toBeLessThan(idealWobble * 1.6);
    expect(fitted.length).toBeLessThan(raw.length / 3); // and much less data to store
    // still the same letters: every fitted point within a pixel (at the writing zoom) of the true path
    for (let i = 0; i < fitted.length; i += 3) {
      let best = Infinity;
      for (let j = 0; j < ideal.length; j += 3) best = Math.min(best, Math.hypot(fitted[i] - ideal[j], fitted[i + 1] - ideal[j + 1]));
      expect(best * zoom).toBeLessThan(1.1);
    }
  });

  it("fitting keeps pressure changes (fountain pen and brush stay expressive)", () => {
    const pts: number[] = [];
    for (let i = 0; i <= 100; i++) pts.push(i, 0, 0.2 + 0.6 * Math.sin((i / 100) * Math.PI)); // straight line, pressure swell
    const out = simplifyStroke(pts, 0.5);
    expect(out.length / 3).toBeGreaterThan(4); // a straight line, but pressure needs the extra points
    const ps = out.filter((_, i) => i % 3 === 2);
    expect(Math.max(...ps)).toBeGreaterThan(0.75);
    expect(out.slice(0, 3)).toEqual(pts.slice(0, 3));
    expect(out.slice(-3)).toEqual(pts.slice(-3));
  });

  it("leaves dots and two-point strokes alone, and never mutates its input", () => {
    expect(fitStroke([1, 2, 0.5], 1)).toEqual([1, 2, 0.5]);
    expect(smoothCapture([1, 2, 0.5], 1)).toEqual([1, 2, 0.5]);
    expect(smoothCapture([1, 2, 0.5, 3, 4, 0.5], 1)).toEqual([1, 2, 0.5, 3, 4, 0.5]);
    const pts = [0, 0, 0.5, 1, 3, 0.5, 2, 0, 0.5];
    const copy = pts.slice();
    smoothCapture(pts, 0.5);
    expect(pts).toEqual(copy);
  });
});
