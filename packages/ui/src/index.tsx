/**
 * @lector/ui
 * Shared visual components and design tokens for web and desktop.
 */
import type { ReactNode } from "react";

export interface SurfaceProps {
  children: ReactNode;
}

export function AppShell({ children }: SurfaceProps) {
  return <div className="min-h-[var(--app-viewport-h,100dvh)] font-sans">{children}</div>;
}
