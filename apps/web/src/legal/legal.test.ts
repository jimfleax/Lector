import { type ReactElement, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ContextMenuProvider } from "../components/ui/context-menu.js";
import { PrivacyPolicyView } from "./PrivacyPolicyView.js";
import { TermsOfServiceView } from "./TermsOfServiceView.js";

const FORBIDDEN_LABELS = [
  /\balpha\b/i,
  /\bdraft\b/i,
  /\bnon-commercial\b/i,
  /\bindia-only\b/i,
  /\b18\+/i,
];

function renderWithContext(element: ReactElement): string {
  return renderToStaticMarkup(createElement(ContextMenuProvider, null, element));
}

describe("legal views", () => {
  it("renders PrivacyPolicyView with wordmark, last-updated date, real privacy sections, and no forbidden labels", () => {
    const html = renderWithContext(createElement(PrivacyPolicyView));

    expect(html).toContain("Lector");
    expect(html).toContain("Privacy Policy");
    expect(html).toContain("Last updated December 2026");
    expect(html).not.toContain('aria-label="Draft notice"');
    expect(html).toContain("Google OAuth");
    expect(html).toContain("drive.file");
    expect(html).toMatch(/local-first/i);
    expect(html).toMatch(/export/i);
    expect(html).toMatch(/deletion/i);
    expect(html).toMatch(/no third-party ad tracking/i);
    expect(html).toContain("Back");
    expect(html).toContain('href="/terms"');
    expect(html).not.toContain("<img");

    for (const pattern of FORBIDDEN_LABELS) {
      expect(html).not.toMatch(pattern);
    }
  });

  it("renders TermsOfServiceView with wordmark, last-updated date, core sections, and no forbidden labels", () => {
    const html = renderWithContext(createElement(TermsOfServiceView));

    expect(html).toContain("Lector");
    expect(html).toContain("Terms of Service");
    expect(html).toContain("Last updated December 2026");
    expect(html).not.toContain('aria-label="Draft notice"');
    expect(html).toContain("Google OAuth");
    expect(html).toContain("drive.file");
    expect(html).toMatch(/export/i);
    expect(html).toMatch(/delete/i);
    expect(html).toContain("Back");
    expect(html).toContain('href="/privacy"');
    expect(html).not.toContain("<img");

    for (const pattern of FORBIDDEN_LABELS) {
      expect(html).not.toMatch(pattern);
    }
  });

  it("accepts an optional onBack callback without throwing during SSR", () => {
    const onBack = vi.fn();
    const privacyHtml = renderWithContext(createElement(PrivacyPolicyView, { onBack }));
    const termsHtml = renderWithContext(createElement(TermsOfServiceView, { onBack }));

    expect(privacyHtml).toContain("<button");
    expect(termsHtml).toContain("<button");
    expect(onBack).not.toHaveBeenCalled();
  });

  it("uses Neo-Swiss typography, readable max width, and hairline separator slots", () => {
    const html = renderWithContext(createElement(PrivacyPolicyView));

    expect(html).toContain("max-w-[840px]");
    expect(html).toContain('data-slot="reveal"');
    expect(html).toContain('data-slot="separator"');
    expect(html).toContain('data-slot="button"');
  });
});
