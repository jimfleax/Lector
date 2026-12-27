import { describe, expect, it } from "vitest";
import { createConnectivityMonitor } from "./connectivity.js";

class FakeEventTarget {
  private readonly listeners = new Map<string, Set<() => void>>();

  addEventListener(type: string, listener: () => void): void {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: () => void): void {
    this.listeners.get(type)?.delete(listener);
  }

  dispatch(type: string): void {
    for (const listener of this.listeners.get(type) ?? []) {
      listener();
    }
  }
}

describe("ConnectivityMonitor (foreground triggers, navigator.onLine as hint only)", () => {
  it("emits online, offline, focus, and visible visibilitychange events", () => {
    const win = new FakeEventTarget();
    const doc = Object.assign(new FakeEventTarget(), { visibilityState: "hidden" as string });
    const nav = { onLine: true };

    const monitor = createConnectivityMonitor({
      windowTarget: win,
      documentTarget: doc,
      navigatorTarget: nav,
      now: () => "2026-01-01T00:00:00.000Z",
    });

    const events: string[] = [];
    const unsubscribe = monitor.subscribe((change) => {
      events.push(
        `${change.event}:${String(change.hint.navigatorOnline)}:${String(change.hint.visible)}`,
      );
    });

    monitor.start();

    nav.onLine = false;
    win.dispatch("offline");

    nav.onLine = true;
    win.dispatch("online");

    win.dispatch("focus");

    // hidden visibilitychange should not trigger a foreground sync hint
    doc.visibilityState = "hidden";
    doc.dispatch("visibilitychange");

    doc.visibilityState = "visible";
    doc.dispatch("visibilitychange");

    expect(events).toEqual([
      "offline:false:false",
      "online:true:false",
      "focus:true:false",
      "visible:true:true",
    ]);

    unsubscribe();
    monitor.stop();

    win.dispatch("online");
    expect(events).toHaveLength(4);
  });

  it("handles missing browser globals safely", () => {
    const monitor = createConnectivityMonitor({
      windowTarget: null,
      documentTarget: null,
      navigatorTarget: null,
    });

    expect(monitor.getHint().navigatorOnline).toBeNull();
    expect(monitor.getHint().visible).toBe(true);
    monitor.start();
    monitor.stop();
  });
});
