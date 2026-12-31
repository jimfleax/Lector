import type { ThemePreference, UserProfile } from "@lector/contracts";
import { AnimatePresence, motion } from "motion/react";
import { Button } from "../components/ui/button.js";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.js";

export interface AuthReadyViewProps {
  readonly user: UserProfile | null;
  readonly busy: boolean;
  readonly errorMessage: string | null;
  readonly onThemeChange: (theme: ThemePreference) => void;
  readonly onSignOut: () => void;
}

export function AuthReadyView({
  user,
  busy,
  errorMessage,
  onThemeChange,
  onSignOut,
}: AuthReadyViewProps) {
  const displayName = user?.displayName ?? "Reader";
  const currentTheme: ThemePreference = user?.preferences.theme ?? "system";

  return (
    <section
      aria-label="Account settings"
      className="box-border w-full max-w-[520px] rounded-[16px] border border-[var(--border)] bg-[var(--background)] p-4 font-sans text-[var(--card-foreground,var(--foreground))] sm:rounded-[20px] sm:p-6"
    >
      <h2 className="m-0 mb-1 text-[1.15rem] font-medium text-[var(--foreground)]">
        Welcome, {displayName}
      </h2>
      <p className="m-0 mb-4 text-[0.875rem] text-[var(--muted-foreground)]">
        Your Lector account is ready.
      </p>

      <div className="mb-4">
        <label
          htmlFor="lector-theme-preference"
          className="mb-1.5 block text-[0.85rem] font-medium text-[var(--foreground)]"
        >
          Appearance
        </label>
        <Select
          value={currentTheme}
          disabled={busy}
          onValueChange={(value) => onThemeChange(value as ThemePreference)}
        >
          <SelectTrigger id="lector-theme-preference" className="w-[10rem]">
            <SelectValue>
              {currentTheme === "light" ? "Light" : currentTheme === "dark" ? "Dark" : "System"}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="system">System</SelectItem>
            <SelectItem value="light">Light</SelectItem>
            <SelectItem value="dark">Dark</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <p className="m-0 mt-3 font-sans text-[0.78125rem] leading-relaxed text-[var(--footnote,var(--muted-foreground))]">
        Google Drive connection is optional and can be skipped — you can add it later.
      </p>

      <div className="mt-4">
        <Button type="button" variant="outline" onClick={onSignOut} disabled={busy}>
          Sign out
        </Button>
      </div>

      <AnimatePresence>
        {errorMessage !== null && (
          <motion.div
            key="auth-ready-error"
            role="alert"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="select-text mt-4 rounded-[16px] border border-[var(--destructive)]/25 bg-[var(--destructive-soft)] px-3.5 py-2.5 text-left font-sans text-[0.8125rem] leading-snug text-[var(--destructive)]"
          >
            {errorMessage}
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
