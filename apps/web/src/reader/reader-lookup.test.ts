import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { computeFloatingStripPosition } from "../annotations/SelectionPopover.js";
import { ReaderLookupSidebar } from "./ReaderLookupSidebar.js";

describe("computeFloatingStripPosition", () => {
  it("anchors above selection rect when there is room", () => {
    const pos = computeFloatingStripPosition(
      { top: 200, left: 300, width: 120, height: 20 },
      1280,
      800,
    );
    expect(pos.placement).toBe("above");
    expect(pos.top).toBeLessThan(200);
    expect(pos.left).toBeGreaterThanOrEqual(12);
  });

  it("flips below selection rect when close to the top edge", () => {
    const pos = computeFloatingStripPosition(
      { top: 18, left: 100, width: 80, height: 18 },
      1280,
      800,
    );
    expect(pos.placement).toBe("below");
    expect(pos.top).toBeGreaterThan(36);
  });

  it("clamps horizontally within narrow viewports", () => {
    const pos = computeFloatingStripPosition(
      { top: 300, left: 1200, width: 100, height: 20 },
      1280,
      800,
      440,
    );
    expect(pos.left).toBeLessThanOrEqual(1280 - 440 - 12);
  });
});

describe("ReaderLookupSidebar", () => {
  it("renders unified panel tabs, auto-lookup toggle, structured prose, and save word CTA", () => {
    const html = renderToStaticMarkup(
      createElement(ReaderLookupSidebar, {
        open: true,
        activeTab: "lookup",
        onChangeTab: () => {},
        onClose: () => {},
        showLookupTab: true,
        showAnnotationsTab: true,
        showReviewTab: true,
        lookup: {
          selectedText: "ephemeral",
          activeTask: "define",
          translateLanguage: "fr",
          result: {
            requestId: "00000000-0000-4000-8000-000000000001",
            task: "define",
            outputText: "### Definition\nLasting for a very short time.\n\n- Brief\n- Fleeting",
            cacheScope: "shared_public",
            cacheTier: "server_shared",
            cacheHit: true,
            modelId: "test-model",
            providerSlug: "test-provider",
            retentionClass: "safety_only_disclosed",
            remainingDailyForTask: 14,
          },
          error: null,
          loading: false,
          pendingConsent: null,
          acceptedConsentVersion: "2026-12-v1",
          autoLookup: true,
          onChangeAutoLookup: () => {},
          onSelectTask: () => {},
          onChangeTranslateLanguage: () => {},
          onConfirmConsent: () => {},
          onCancelConsent: () => {},
          onRevokeConsent: () => {},
          onSaveWord: () => {},
        },
      }),
    );

    expect(html).toContain('aria-label="Lookup sidebar"');
    expect(html).toContain("Auto-lookup on select");
    expect(html).toContain("ephemeral");
    expect(html).toContain("Definition");
    expect(html).toContain("Lasting for a very short time.");
    expect(html).toContain("14 left today");
    expect(html).toContain("shared cache");
    expect(html).toContain("Save word");
    expect(html).toContain("Revoke");
    expect(html).not.toContain("<pre");
  });
});
