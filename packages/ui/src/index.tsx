/**
 * @lector/ui
 * Shared visual components and design tokens for web and desktop.
 */
import type { ReactNode } from "react";

export interface SurfaceProps {
  children: ReactNode;
}

export function AppShell({ children }: SurfaceProps) {
  return (
    <div style={{ minHeight: "100vh", fontFamily: "system-ui, sans-serif" }}>
      {children}
    </div>
  );
}
