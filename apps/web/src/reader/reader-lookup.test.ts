import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  computeFloatingLookupPosition,
  computeFloatingStripPosition,
} from "../annotations/SelectionPopover.js";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { ReaderLookupSidebar } from "./ReaderLookupSidebar.js";
import {
  buildQuickSaveVocabPayload,
  clearAllReaderTextSelections,
  resolveOutsidePointerDismiss,
} from "./ReaderShell.js";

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

describe("computeFloatingLookupPosition", () => {
  it("anchors compact capsule above selection and centers arrow on word", () => {
    const pos = computeFloatingLookupPosition({
      rect: { top: 240, left: 500, width: 80, height: 22 },
      viewportWidth: 1280,
      viewportHeight: 800,
      expanded: false,
    });
    expect(pos.placement).toBe("above");
    expect(pos.effectiveWidth).toBe(200);
    expect(pos.top).toBeLessThan(240);
    expect(pos.arrowLeft).toBeCloseTo(100, 0);
  });

  it("prefers below when expanded and space allows, flipping above near bottom edge", () => {
    const belowPos = computeFloatingLookupPosition({
      rect: { top: 200, left: 400, width: 80, height: 22 },
      viewportWidth: 1280,
      viewportHeight: 800,
      expanded: true,
    });
    expect(belowPos.placement).toBe("below");
    expect(belowPos.top).toBeGreaterThan(222);
    expect(belowPos.effectiveWidth).toBe(360);

    const abovePos = computeFloatingLookupPosition({
      rect: { top: 700, left: 400, width: 80, height: 22 },
      viewportWidth: 1280,
      viewportHeight: 800,
      expanded: true,
    });
    expect(abovePos.placement).toBe("above");
    expect(abovePos.top).toBeLessThan(700);
    expect(abovePos.maxBodyHeight).toBeGreaterThanOrEqual(110);
  });

  it("clamps popover left edge and arrow offset near screen edges and mobile widths", () => {
    const rightEdge = computeFloatingLookupPosition({
      rect: { top: 200, left: 1220, width: 40, height: 20 },
      viewportWidth: 1280,
      viewportHeight: 800,
      expanded: true,
    });
    expect(rightEdge.left).toBe(1280 - 360 - 12);
    expect(rightEdge.arrowLeft).toBeLessThanOrEqual(360 - 22);
    expect(rightEdge.arrowLeft).toBeGreaterThanOrEqual(22);

    const mobile = computeFloatingLookupPosition({
      rect: { top: 220, left: 12, width: 60, height: 20 },
      viewportWidth: 360,
      viewportHeight: 640,
      expanded: true,
    });
    expect(mobile.effectiveWidth).toBe(336);
    expect(mobile.left).toBe(12);
    expect(mobile.arrowLeft).toBeGreaterThanOrEqual(22);
    expect(mobile.maxBodyHeight).toBeLessThanOrEqual(Math.floor(640 * 0.38));
  });
});

describe("ReaderLookupSidebar", () => {
  it("renders unified panel tabs, auto-lookup toggle, structured prose, and save word CTA", () => {
    const html = renderToStaticMarkup(
      createElement(
        ContextMenuProvider,
        null,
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
            onSpeak: () => {},
          },
        }),
      ),
    );

    expect(html).toContain('aria-label="Lookup sidebar"');
    expect(html).toContain('aria-label="Listen to selection"');
    expect(html).toContain('data-selectable="true"');
    expect(html).toContain("select-text");
    expect(html).toContain('data-slot="toggle-group"');
    expect(html).toContain('data-slot="tabs"');
    expect(html).toContain('data-slot="tabs-list"');
    expect(html).toContain('data-slot="tabs-trigger"');
    expect(html).toContain("Auto-lookup on select");
    expect(html).toContain("ephemeral");
    expect(html).toContain("Definition");
    expect(html).toContain("Lasting for a very short time.");
    expect(html).toContain("14 left today");
    expect(html).toContain("Quick answer");
    expect(html).toContain("Save word");
    expect(html).toContain("Turn off");
    expect(html).not.toContain("<pre");
  });
});

describe("resolveOutsidePointerDismiss", () => {
  const base = {
    inOverlayPortal: false,
    inHighlightMark: false,
    inSelectionStrip: false,
    inSidebar: false,
    inNoteDraft: false,
    inVocabDraft: false,
    inSidebarToggle: false,
  };

  it("dismisses strip, sidebar, and drafts on ordinary outside clicks (including book content)", () => {
    expect(resolveOutsidePointerDismiss(base)).toEqual({
      dismissStrip: true,
      dismissSidebar: true,
      dismissNoteDraft: true,
      dismissVocabDraft: true,
    });
  });

  it("never dismisses anything when clicking inside a Radix overlay portal", () => {
    expect(resolveOutsidePointerDismiss({ ...base, inOverlayPortal: true })).toEqual({
      dismissStrip: false,
      dismissSidebar: false,
      dismissNoteDraft: false,
      dismissVocabDraft: false,
    });
  });

  it("keeps strip and sidebar open when clicking inside either panel or a draft form", () => {
    expect(resolveOutsidePointerDismiss({ ...base, inSelectionStrip: true })).toMatchObject({
      dismissStrip: false,
      dismissSidebar: false,
    });
    expect(resolveOutsidePointerDismiss({ ...base, inSidebar: true })).toMatchObject({
      dismissStrip: false,
      dismissSidebar: false,
    });
    expect(resolveOutsidePointerDismiss({ ...base, inNoteDraft: true })).toEqual({
      dismissStrip: false,
      dismissSidebar: false,
      dismissNoteDraft: false,
      dismissVocabDraft: true,
    });
    expect(resolveOutsidePointerDismiss({ ...base, inVocabDraft: true })).toEqual({
      dismissStrip: false,
      dismissSidebar: false,
      dismissNoteDraft: true,
      dismissVocabDraft: false,
    });
  });

  it("protects highlight clicks (strip stays open) and sidebar toggles (no flicker)", () => {
    expect(resolveOutsidePointerDismiss({ ...base, inHighlightMark: true })).toMatchObject({
      dismissStrip: false,
      dismissSidebar: true,
    });
    expect(resolveOutsidePointerDismiss({ ...base, inSidebarToggle: true })).toMatchObject({
      dismissStrip: true,
      dismissSidebar: false,
    });
  });
});

describe("buildQuickSaveVocabPayload", () => {
  it("builds a trimmed, length-clamped payload for instant one-click saving", () => {
    expect(
      buildQuickSaveVocabPayload({
        bookId: "book-1",
        term: "  ephemeral  ",
        context: "  an ephemeral moment ",
        aiDefinition: "lasting briefly",
        sourceAnnotationId: "ann-1",
      }),
    ).toEqual({
      bookId: "book-1",
      term: "ephemeral",
      context: "an ephemeral moment",
      aiDefinition: "lasting briefly",
      sourceAnnotationId: "ann-1",
      reviewStatus: "new",
    });

    const clamped = buildQuickSaveVocabPayload({
      bookId: "book-1",
      term: "a".repeat(250),
      context: "c".repeat(600),
      aiDefinition: "d".repeat(2500),
    });
    expect(clamped?.term.length).toBe(200);
    expect(clamped?.context?.length).toBe(500);
    expect(clamped?.aiDefinition?.length).toBe(2000);
  });

  it("returns null for blank selections", () => {
    expect(buildQuickSaveVocabPayload({ bookId: "book-1", term: "   " })).toBeNull();
  });
});

describe("clearAllReaderTextSelections", () => {
  it("removes ranges inside both light DOM and nested shadowRoot iframes", () => {
    const removeIframeRanges = () => {
      called += 1;
    };
    let called = 0;
    const fakeIframe = {
      contentDocument: {
        getSelection: () => ({ removeAllRanges: removeIframeRanges }),
      },
    };
    const fakeShadow = {
      querySelectorAll: (sel: string) => (sel === "iframe" ? [fakeIframe] : []),
    };
    const fakeHost = {
      querySelectorAll: (sel: string) => (sel === "*" ? [{ shadowRoot: fakeShadow }] : []),
    } as unknown as ParentNode;

    clearAllReaderTextSelections(fakeHost);
    expect(called).toBe(1);
  });
});
