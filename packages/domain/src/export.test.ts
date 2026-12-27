import { describe, expect, it } from "vitest";
import {
  EXPORT_JOB_STATES,
  EXPORT_LIMITS,
  escapeCsvCell,
  escapeHtml,
  escapeMarkdown,
  formatSafeMarkdownNote,
  neutralizeCsvFormula,
} from "./export.js";

describe("export domain", () => {
  it("defines export job states and positive limits", () => {
    expect(EXPORT_JOB_STATES).toEqual(["pending", "streaming", "completed", "failed"]);
    expect(EXPORT_LIMITS.maxBooks).toBeGreaterThan(0);
    expect(EXPORT_LIMITS.maxAnnotations).toBeGreaterThan(0);
    expect(EXPORT_LIMITS.maxArchiveBytes).toBeGreaterThan(0);
  });

  it("neutralizes CSV formula injection prefixes", () => {
    expect(neutralizeCsvFormula("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(neutralizeCsvFormula("+1234")).toBe("'+1234");
    expect(neutralizeCsvFormula("-5+5")).toBe("'-5+5");
    expect(neutralizeCsvFormula("@cmd")).toBe("'@cmd");
    expect(neutralizeCsvFormula("\tcmd")).toBe("'\tcmd");
    expect(neutralizeCsvFormula("\rcmd")).toBe("'\rcmd");
    expect(neutralizeCsvFormula("safe text")).toBe("safe text");
  });

  it("escapes CSV cells with commas, quotes, newlines, and formulas", () => {
    expect(escapeCsvCell('=1+1,"test"')).toBe('"\'=1+1,""test"""');
    expect(escapeCsvCell("plain")).toBe("plain");
    expect(escapeCsvCell(42)).toBe("42");
    expect(escapeCsvCell(null)).toBe("");
  });

  it("escapes HTML special characters to prevent XSS", () => {
    expect(escapeHtml(`<script>alert("x" & 'y')</script>`)).toBe(
      "&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39;)&lt;/script&gt;",
    );
  });

  it("escapes Markdown control characters and formats safe notes", () => {
    expect(escapeMarkdown("[link](x) *bold* _it_ `#h`")).toContain("\\[link\\]");
    const md = formatSafeMarkdownNote({
      title: "My <Note>",
      body: "Body with *stars*",
      sourceQuote: "Quoted text",
      createdAt: "2026-12-28T00:00:00.000Z",
    });
    expect(md).toContain("## My \\<Note\\>");
    expect(md).toContain("> Quoted text");
    expect(md).toContain("Body with \\*stars\\*");
  });
});
