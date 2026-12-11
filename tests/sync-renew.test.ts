import "fake-indexeddb/auto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { closeDB, setDbName } from "../src/storage/db";
import { auth, getToken, invalidateToken, renewWebSignIn, webTokenDue, RENEW_AHEAD_MS } from "../src/sync/google";
import { settingsStore } from "../src/state/store";
import { autoSyncWait, MIN_AUTO_GAP_MS, IDLE_MS, EDIT_DELAY_MS, POLL_MS } from "../src/sync/scheduler";

const DRIVE = "https://www.googleapis.com/auth/drive.file openid email";
let requests: { prompt: string; hint?: string }[] = [];

/** A stand-in for Google's sign-in script: answers like an account that already allowed Notefira. */
function fakeGoogle(answer: (cfg: any) => void) {
  requests = [];
  vi.stubGlobal("window", {
    google: { accounts: { oauth2: { initTokenClient: (cfg: any) => ({ requestAccessToken: () => (requests.push({ prompt: cfg.prompt, hint: cfg.login_hint }), answer(cfg)) }) } } },
  });
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("sessionStorage", { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() });
}

beforeAll(() => {
  setDbName(`sync-renew-${Date.now()}`);
  settingsStore.set({ googleClientId: "test-client.apps.googleusercontent.com" } as any);
});
afterAll(() => closeDB());
afterEach(() => {
  invalidateToken();
  auth.set({ account: null, needsReconnect: false });
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("web sign-in renews itself", () => {
  it("an expired sign-in is renewed without the account picker or consent screen, and sync can carry on", async () => {
    fakeGoogle((cfg) => cfg.callback({ access_token: "fresh-token", expires_in: 3600, scope: DRIVE }));
    auth.set({ account: { email: "me@example.com", name: "Me" }, needsReconnect: true });
    expect(webTokenDue()).toBe(true);
    expect(await renewWebSignIn(true)).toBe(true);
    expect(requests).toEqual([{ prompt: "", hint: "me@example.com" }]);
    expect(auth.get().needsReconnect).toBe(false);
    expect(await getToken()).toBe("fresh-token");
    expect(webTokenDue()).toBe(false);
  });

  it("renews ahead of expiry, before sync would have to stop", async () => {
    fakeGoogle((cfg) => cfg.callback({ access_token: "short", expires_in: 60 + RENEW_AHEAD_MS / 1000 - 60, scope: DRIVE }));
    auth.set({ account: { email: "me@example.com", name: "Me" }, needsReconnect: false });
    await renewWebSignIn(true);
    // still valid, but inside the renewal window
    expect(await getToken()).toBe("short");
    expect(webTokenDue()).toBe(true);
  });

  it("a refused renewal keeps the Reconnect button and isn't retried on every click", async () => {
    fakeGoogle((cfg) => cfg.error_callback({ type: "popup_closed" }));
    auth.set({ account: { email: "me@example.com", name: "Me" }, needsReconnect: false });
    expect(await renewWebSignIn(true)).toBe(false);
    expect(auth.get().needsReconnect).toBe(true);
    expect(await renewWebSignIn()).toBe(false);
    expect(requests.length).toBe(1);
  });

  it("access without Drive permission is not kept", async () => {
    fakeGoogle((cfg) => cfg.callback({ access_token: "no-drive", expires_in: 3600, scope: "openid email" }));
    auth.set({ account: { email: "me@example.com", name: "Me" }, needsReconnect: false });
    expect(await renewWebSignIn(true)).toBe(false);
    expect(auth.get().needsReconnect).toBe(true);
    await expect(getToken()).rejects.toThrow();
  });

  it("nothing is renewed when signed out", async () => {
    fakeGoogle((cfg) => cfg.callback({ access_token: "x", expires_in: 3600, scope: DRIVE }));
    expect(webTokenDue()).toBe(false);
    expect(await renewWebSignIn(true)).toBe(false);
    expect(requests.length).toBe(0);
  });
});

describe("automatic sync timing", () => {
  it("runs within seconds of an edit and checks other devices every 30 seconds", () => {
    expect(EDIT_DELAY_MS).toBeLessThanOrEqual(3000);
    expect(MIN_AUTO_GAP_MS).toBeLessThanOrEqual(6000);
    expect(POLL_MS).toBeLessThanOrEqual(30_000);
    const now = 1_000_000;
    expect(autoSyncWait({ now, manual: false, pointerDown: false, lastInputAt: now - IDLE_MS, lastRunStartedAt: now - MIN_AUTO_GAP_MS })).toBe(0);
  });
});
