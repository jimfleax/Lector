import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { Switch } from "@/components/ui/switch.js";
import { cn } from "@/lib/utils.js";

export interface SettingsCardProps extends Omit<ComponentPropsWithoutRef<"section">, "children"> {
  readonly headingId: string;
  readonly children: ReactNode;
}

export function SettingsCard({ headingId, className, children, ...props }: SettingsCardProps) {
  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        "flex h-full flex-col gap-4 rounded-[16px] bg-[var(--surface-soft)] p-4 sm:gap-5 sm:rounded-[20px] sm:p-8",
        className,
      )}
      {...props}
    >
      {children}
    </section>
  );
}

export interface SettingsAlertProps {
  readonly message: string;
  readonly className?: string;
}

export function SettingsAlert({ message, className }: SettingsAlertProps) {
  return (
    <p
      role="alert"
      data-selectable="true"
      className={cn(
        "select-text m-0 rounded-[12px] bg-[var(--destructive-soft)] px-4 py-3 font-sans text-[0.875rem] text-[var(--destructive)]",
        className,
      )}
    >
      {message}
    </p>
  );
}

export interface SettingsSwitchRowProps {
  readonly id: string;
  readonly name: string;
  readonly label: string;
  readonly description: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly dataField?: string;
  readonly onCheckedChange: (checked: boolean) => void;
}

/**
 * Accessible switch row: only the concise label is inside `<label>`, while the
 * longer description is associated via `aria-describedby`.
 */
export function SettingsSwitchRow({
  id,
  name,
  label,
  description,
  checked,
  disabled = false,
  dataField,
  onCheckedChange,
}: SettingsSwitchRowProps) {
  const descriptionId = `${id}-description`;

  return (
    <div className="flex items-start justify-between gap-4 sm:gap-6">
      <div className="flex flex-1 flex-col gap-1">
        <label
          htmlFor={id}
          className="cursor-pointer font-sans text-[0.9375rem] font-medium text-[var(--foreground)]"
        >
          {label}
        </label>
        <p
          id={descriptionId}
          className="m-0 font-sans text-[0.875rem] leading-relaxed text-[var(--muted-foreground)]"
        >
          {description}
        </p>
      </div>
      <Switch
        id={id}
        name={name}
        data-field={dataField}
        aria-describedby={descriptionId}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
        className="mt-0.5 shrink-0"
      />
    </div>
  );
}
