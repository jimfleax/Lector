import type { ThemePreference } from "@lector/contracts";
import { useEffect } from "react";

export function resolveEffectiveTheme(
  preference: ThemePreference,
  prefersDark: boolean,
): "light" | "dark" {
  if (preference === "dark") {
    return "dark";
  }
  if (preference === "light") {
    return "light";
  }
  return prefersDark ? "dark" : "light";
}

export function useThemePreference(preference: ThemePreference): void {
  useEffect(() => {
    if (typeof document === "undefined" || typeof window === "undefined") {
      return;
    }
    const root = document.documentElement;
    const mq =
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-color-scheme: dark)")
        : null;

    const apply = () => {
      const effective = resolveEffectiveTheme(preference, mq?.matches ?? false);
      root.classList.toggle("dark", effective === "dark");
    };

    apply();

    if (preference !== "system" || !mq) {
      return;
    }
    const handleChange = () => apply();
    mq.addEventListener("change", handleChange);
    return () => {
      mq.removeEventListener("change", handleChange);
    };
  }, [preference]);
}
