import type { HighlightColor } from "@lector/contracts";

export type SelectableHighlightColor = Exclude<HighlightColor, "none">;

export const SELECTABLE_HIGHLIGHT_COLORS: readonly SelectableHighlightColor[] = [
  "yellow",
  "green",
  "blue",
  "pink",
  "purple",
];

export interface SelectionPopoverProps {
  readonly selectedText?: string | undefined;
  readonly disabled?: boolean | undefined;
  readonly onHighlight: (color: SelectableHighlightColor) => void;
  readonly onAddNote: () => void;
  readonly onSaveWord: () => void;
  readonly onDismiss?: (() => void) | undefined;
}

export function SelectionPopover(props: SelectionPopoverProps) {
  const { disabled = false, onHighlight, onAddNote, onSaveWord, onDismiss } = props;

  return (
    <div
      role="toolbar"
      aria-label="Selection actions"
      style={{
        display: "inline-flex",
        flexWrap: "wrap",
        gap: "0.25rem",
        alignItems: "center",
        padding: "0.25rem",
        border: "1px solid #d4d4d8",
        borderRadius: 4,
      }}
    >
      {SELECTABLE_HIGHLIGHT_COLORS.map((color) => (
        <button
          key={color}
          type="button"
          disabled={disabled}
          aria-label={`Highlight ${color}`}
          data-color={color}
          onClick={() => onHighlight(color)}
        >
          {color}
        </button>
      ))}
      <button type="button" disabled={disabled} onClick={onAddNote}>
        Add Note
      </button>
      <button type="button" disabled={disabled} onClick={onSaveWord}>
        Save Word
      </button>
      {onDismiss !== undefined && (
        <button
          type="button"
          disabled={disabled}
          aria-label="Dismiss selection"
          onClick={onDismiss}
        >
          Close
        </button>
      )}
    </div>
  );
}
