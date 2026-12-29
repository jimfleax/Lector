import { describe, expect, it } from "vitest";
import {
  CANONICAL_READER_THEME_IDS,
  READER_THEMES,
  resolveReaderTheme,
  sanitizeFontFamily,
} from "./themes.js";

describe("reader themes", () => {
  it("defines all 6 canonical theme palettes with exact tokens", () => {
    expect(CANONICAL_READER_THEME_IDS).toEqual([
      "warm-paper",
      "crisp-daylight",
      "sepia-paper",
      "soft-sage",
      "matte-charcoal",
      "night-amber",
    ]);

    expect(READER_THEMES["warm-paper"]).toEqual({
      id: "warm-paper",
      label: "Warm Paper",
      canvas: "#F7F4EE",
      ink: "#2D2B28",
      surface: "#EFECE4",
      muted: "#6B655D",
      accent: "#2E5E73",
      isDark: false,
      contrast: "~12.9:1",
    });
    expect(READER_THEMES["crisp-daylight"]).toEqual({
      id: "crisp-daylight",
      label: "Crisp Daylight",
      canvas: "#FFFFFF",
      ink: "#18181B",
      surface: "#F4F4F5",
      muted: "#52525B",
      accent: "#1D4ED8",
      isDark: false,
      contrast: "~17.6:1",
    });
    expect(READER_THEMES["sepia-paper"]).toEqual({
      id: "sepia-paper",
      label: "Sepia Paper",
      canvas: "#F4ECD8",
      ink: "#433428",
      surface: "#EBE1C9",
      muted: "#6E5E4D",
      accent: "#7A4E2D",
      isDark: false,
      contrast: "~10.1:1",
    });
    expect(READER_THEMES["soft-sage"]).toEqual({
      id: "soft-sage",
      label: "Soft Sage",
      canvas: "#E6EDE4",
      ink: "#243028",
      surface: "#DBE4D8",
      muted: "#526157",
      accent: "#2D5F4B",
      isDark: false,
      contrast: "~11.6:1",
    });
    expect(READER_THEMES["matte-charcoal"]).toEqual({
      id: "matte-charcoal",
      label: "Matte Charcoal",
      canvas: "#1A1B1E",
      ink: "#CFCBC3",
      surface: "#23252A",
      muted: "#8F8B82",
      accent: "#7DA8C4",
      isDark: true,
      contrast: "~10.6:1",
    });
    expect(READER_THEMES["night-amber"]).toEqual({
      id: "night-amber",
      label: "Night Amber (OLED)",
      canvas: "#090909",
      ink: "#B8AA96",
      surface: "#141312",
      muted: "#8A8072",
      accent: "#C48F5A",
      isDark: true,
      contrast: "~8.7:1",
    });
  });

  it("maps legacy theme names and system preference to canonical palettes", () => {
    expect(resolveReaderTheme("light").id).toBe("warm-paper");
    expect(resolveReaderTheme("dark").id).toBe("matte-charcoal");
    expect(resolveReaderTheme("sepia").id).toBe("sepia-paper");
    expect(resolveReaderTheme("system", false).id).toBe("warm-paper");
    expect(resolveReaderTheme("system", true).id).toBe("matte-charcoal");
    expect(resolveReaderTheme(undefined, false).id).toBe("warm-paper");
    expect(resolveReaderTheme(undefined, true).id).toBe("matte-charcoal");
    for (const id of CANONICAL_READER_THEME_IDS) {
      expect(resolveReaderTheme(id).id).toBe(id);
    }
  });

  it("maintains WCAG AA (>= 4.5:1) contrast for night-amber muted on surface", () => {
    const relativeLuminance = (hex: string): number => {
      const n = Number.parseInt(hex.slice(1), 16);
      const [r = 0, g = 0, b = 0] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const contrastRatio = (fg: string, bg: string): number => {
      const l1 = relativeLuminance(fg);
      const l2 = relativeLuminance(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const nightAmber = READER_THEMES["night-amber"];
    expect(contrastRatio(nightAmber.muted, nightAmber.surface)).toBeGreaterThanOrEqual(4.5);
  });
});

describe("sanitizeFontFamily", () => {
  it("accepts valid font family names", () => {
    expect(sanitizeFontFamily("Literata")).toBe("Literata");
    expect(sanitizeFontFamily("  Source Serif 4  ")).toBe("Source Serif 4");
    expect(sanitizeFontFamily("IBM_Plex-Serif 2")).toBe("IBM_Plex-Serif 2");
  });

  it("rejects CSS injection payloads, empty strings, and overlong names", () => {
    expect(sanitizeFontFamily("")).toBeUndefined();
    expect(sanitizeFontFamily("   ")).toBeUndefined();
    expect(sanitizeFontFamily(undefined)).toBeUndefined();
    expect(sanitizeFontFamily(`"Arial"`)).toBeUndefined();
    expect(sanitizeFontFamily("Arial; color: red")).toBeUndefined();
    expect(sanitizeFontFamily("Arial, serif")).toBeUndefined();
    expect(sanitizeFontFamily("url(https://evil.example/font.woff2)")).toBeUndefined();
    expect(sanitizeFontFamily("Arial } body { display: none")).toBeUndefined();
    expect(sanitizeFontFamily("A".repeat(81))).toBeUndefined();
    expect(sanitizeFontFamily("A".repeat(80))).toBe("A".repeat(80));
  });
});
