import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { InstallPromptCard } from "./InstallPromptCard.js";
import { applySwUpdate, shouldRegisterSw } from "./register-sw.js";
import { INSTALL_DISMISSED_STORAGE_KEY } from "./useInstallPrompt.js";

const webRoot = resolve(import.meta.dirname, "../..");
const repoRoot = resolve(webRoot, "../..");

describe("PWA app shell", () => {
  describe("shouldRegisterSw", () => {
    it("registers only in production web browsers with serviceWorker support", () => {
      expect(shouldRegisterSw({ isProd: true, isDesktop: false, hasServiceWorker: true })).toBe(
        true,
      );
      expect(shouldRegisterSw({ isProd: false, isDesktop: false, hasServiceWorker: true })).toBe(
        false,
      );
      expect(shouldRegisterSw({ isProd: true, isDesktop: true, hasServiceWorker: true })).toBe(
        false,
      );
      expect(shouldRegisterSw({ isProd: true, isDesktop: false, hasServiceWorker: false })).toBe(
        false,
      );
    });
  });

  describe("applySwUpdate", () => {
    it("returns false when no waiting worker exists", () => {
      const reload = vi.fn();
      expect(applySwUpdate({ waiting: null }, { reload })).toBe(false);
      expect(reload).not.toHaveBeenCalled();
    });

    it("posts SKIP_WAITING and reloads exactly once on controllerchange", () => {
      const postMessage = vi.fn();
      const listeners = new Set<() => void>();
      const serviceWorker = {
        addEventListener: vi.fn((type: string, cb: () => void) => {
          if (type === "controllerchange") {
            listeners.add(cb);
          }
        }),
        removeEventListener: vi.fn((type: string, cb: () => void) => {
          if (type === "controllerchange") {
            listeners.delete(cb);
          }
        }),
      };
      const reload = vi.fn();
      const waiting = { postMessage } as unknown as ServiceWorker;

      expect(applySwUpdate({ waiting }, { serviceWorker, reload })).toBe(true);
      expect(postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
      expect(reload).not.toHaveBeenCalled();

      // Simulate controllerchange firing twice (should reload only once).
      for (const listener of [...listeners]) {
        listener();
      }
      for (const listener of [...listeners]) {
        listener();
      }
      expect(reload).toHaveBeenCalledTimes(1);
      expect(serviceWorker.removeEventListener).toHaveBeenCalledTimes(1);
    });

    it("cleans up controllerchange listener after timeout when SKIP_WAITING never activates", async () => {
      vi.useFakeTimers();
      try {
        const postMessage = vi.fn();
        const serviceWorker = {
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        };
        const reload = vi.fn();
        const waiting = { postMessage } as unknown as ServiceWorker;

        expect(applySwUpdate({ waiting }, { serviceWorker, reload, timeoutMs: 25 })).toBe(true);
        await vi.advanceTimersByTimeAsync(30);
        expect(serviceWorker.removeEventListener).toHaveBeenCalledTimes(1);
        expect(reload).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe("useInstallPrompt constants", () => {
    it("uses the expected persistent dismiss key", () => {
      expect(INSTALL_DISMISSED_STORAGE_KEY).toBe("lector:pwa:install-dismissed");
    });
  });

  describe("InstallPromptCard", () => {
    it("renders accessible install prompt with Lector wordmark, illustration, and actions", () => {
      const html = renderToStaticMarkup(
        createElement(
          ContextMenuProvider,
          null,
          createElement(InstallPromptCard, {
            onInstall: () => {},
            onDismiss: () => {},
          }),
        ),
      );

      expect(html).toContain('role="status"');
      expect(html).toContain('aria-label="Install Lector"');
      expect(html).toContain("Install");
      expect(html).toContain("Lector");
      expect(html).toContain("Add to your home screen for quiet, offline reading in one tap.");
      expect(html).toContain('aria-label="Dismiss install prompt"');
      expect(html).toContain("Later");
      expect(html).toContain("<svg");
      expect(html).not.toContain("<img");
    });
  });

  describe("site.webmanifest", () => {
    it("includes required PWA metadata and preserves existing config", () => {
      const manifest = JSON.parse(
        readFileSync(resolve(webRoot, "public/site.webmanifest"), "utf8"),
      ) as Record<string, unknown>;

      expect(manifest.id).toBe("/");
      expect(manifest.name).toBe("Lector");
      expect(manifest.start_url).toBe("/");
      expect(manifest.display).toBe("standalone");
      expect(manifest.theme_color).toBe("#395fa2");
      expect(manifest.prefer_related_applications).toBe(false);
      expect(manifest.categories).toEqual(["books", "education", "productivity"]);
      expect(typeof manifest.description).toBe("string");
      expect((manifest.description as string).length).toBeGreaterThan(0);
      expect(Array.isArray(manifest.icons)).toBe(true);
      expect((manifest.icons as unknown[]).length).toBe(4);
    });
  });

  describe("sw.js static safety checks", () => {
    const swSource = readFileSync(resolve(webRoot, "public/sw.js"), "utf8");

    it("uses lector-shell-v1 cache and does not auto-skipWaiting in install", () => {
      expect(swSource).toContain('CACHE_VERSION = "lector-shell-v1"');

      const installBlockMatch = swSource.match(/addEventListener\("install",[\s\S]*?\n\}\);/);
      expect(installBlockMatch).not.toBeNull();
      expect(installBlockMatch?.[0]).not.toContain("skipWaiting");

      expect(swSource).toContain('event.data.type === "SKIP_WAITING"');
      expect(swSource).toContain("self.skipWaiting()");
    });

    it("explicitly bypasses /api/, /media/, /sw.js, and Range requests", () => {
      expect(swSource).toContain('path.startsWith("/api/")');
      expect(swSource).toContain('path.startsWith("/media/")');
      expect(swSource).toContain('path === "/sw.js"');
      expect(swSource).toContain('request.headers.has("range")');
    });

    it("uses Promise.allSettled for precaching", () => {
      expect(swSource).toContain("Promise.allSettled");
    });
  });

  describe("vercel.json headers", () => {
    it("configures /sw.js and /offline.html headers without /api catch-all", () => {
      const vercelConfig = JSON.parse(readFileSync(resolve(repoRoot, "vercel.json"), "utf8")) as {
        headers: Array<{ source: string; headers: Array<{ key: string; value: string }> }>;
        rewrites: Array<{ source: string; destination: unknown }>;
      };

      const swHeader = vercelConfig.headers.find((entry) => entry.source === "/sw.js");
      expect(swHeader).toBeDefined();
      expect(swHeader?.headers).toContainEqual({
        key: "Cache-Control",
        value: "no-cache, must-revalidate",
      });
      expect(swHeader?.headers).toContainEqual({
        key: "Service-Worker-Allowed",
        value: "/",
      });

      const offlineHeader = vercelConfig.headers.find((entry) => entry.source === "/offline.html");
      expect(offlineHeader).toBeDefined();
      expect(offlineHeader?.headers).toContainEqual({
        key: "Cache-Control",
        value: "public, max-age=3600, stale-while-revalidate=86400",
      });

      // Ensure no rewrite sends /api/* to index.html or web service.
      const apiRewrites = vercelConfig.rewrites.filter((r) => r.source.includes("/api"));
      expect(apiRewrites.length).toBe(1);
      expect(apiRewrites[0]?.destination).toEqual({ service: "api" });
    });
  });

  describe("index.html", () => {
    it("adds PWA meta tags and preserves viewport-fit=cover without maximum-scale", () => {
      const html = readFileSync(resolve(webRoot, "index.html"), "utf8");
      expect(html).toContain("viewport-fit=cover");
      expect(html).not.toContain("maximum-scale");
      expect(html).toContain('name="mobile-web-app-capable" content="yes"');
      expect(html).toContain('name="apple-mobile-web-app-capable" content="yes"');
      expect(html).toContain('name="apple-mobile-web-app-status-bar-style" content="default"');
      expect(html).toContain('name="apple-mobile-web-app-title" content="Lector"');
    });
  });
});
