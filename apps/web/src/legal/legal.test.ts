import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PrivacyPolicyView } from "./PrivacyPolicyView.js";
import { TermsOfServiceView } from "./TermsOfServiceView.js";

const FORBIDDEN_LABELS = [/\balpha\b/i, /\bnon-commercial\b/i, /\bindia-only\b/i, /\b18\+/i];

describe("legal views", () => {
  it("renders PrivacyPolicyView with wordmark, draft notice, real privacy sections, and no forbidden labels", () => {
    const html = renderToStaticMarkup(createElement(PrivacyPolicyView));

    expect(html).toContain("Lector");
    expect(html).toContain("Privacy Policy");
    expect(html).toMatch(/draft/i);
    expect(html).toContain("Google OAuth");
    expect(html).toContain("drive.file");
    expect(html).toMatch(/local-first/i);
    expect(html).toMatch(/export/i);
    expect(html).toMatch(/deletion/i);
    expect(html).toMatch(/no third-party ad tracking/i);
    expect(html).toContain("Back");
    expect(html).toContain('href="#/terms"');
    expect(html).not.toContain("<img");

    for (const pattern of FORBIDDEN_LABELS) {
      expect(html).not.toMatch(pattern);
    }
  });

  it("renders TermsOfServiceView with wordmark, draft notice, core sections, and no forbidden labels", () => {
    const html = renderToStaticMarkup(createElement(TermsOfServiceView));

    expect(html).toContain("Lector");
    expect(html).toContain("Terms of Service");
    expect(html).toMatch(/draft/i);
    expect(html).toContain("Google OAuth");
    expect(html).toContain("drive.file");
    expect(html).toMatch(/export/i);
    expect(html).toMatch(/delete/i);
    expect(html).toContain("Back");
    expect(html).toContain('href="#/privacy"');
    expect(html).not.toContain("<img");

    for (const pattern of FORBIDDEN_LABELS) {
      expect(html).not.toMatch(pattern);
    }
  });

  it("accepts an optional onBack callback without throwing during SSR", () => {
    const onBack = vi.fn();
    const privacyHtml = renderToStaticMarkup(createElement(PrivacyPolicyView, { onBack }));
    const termsHtml = renderToStaticMarkup(createElement(TermsOfServiceView, { onBack }));

    expect(privacyHtml).toContain("<button");
    expect(termsHtml).toContain("<button");
    expect(onBack).not.toHaveBeenCalled();
  });

  it("uses Neo-Swiss typography, readable max width, and hairline separator slots", () => {
    const html = renderToStaticMarkup(createElement(PrivacyPolicyView));

    expect(html).toContain("max-w-[680px]");
    expect(html).toContain('data-slot="reveal"');
    expect(html).toContain('data-slot="separator"');
    expect(html).toContain('data-slot="button"');
  });
});
