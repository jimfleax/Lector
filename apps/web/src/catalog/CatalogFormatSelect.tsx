import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select.js";

export interface CatalogFormatSelectProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
}

export function CatalogFormatSelect({ value, onChange }: CatalogFormatSelectProps) {
  return (
    <div className="flex flex-col gap-1.5 font-sans text-[0.8125rem] font-medium text-[var(--muted-foreground)]">
      <span>Format</span>
      <Select
        value={value === "" ? "__all__" : value}
        onValueChange={(next) => onChange(next === "__all__" ? "" : next)}
      >
        <SelectTrigger aria-label="Format">
          <SelectValue placeholder="Any" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__all__">Any</SelectItem>
          <SelectItem value="epub">EPUB</SelectItem>
          <SelectItem value="pdf">PDF</SelectItem>
          <SelectItem value="txt">TXT</SelectItem>
          <SelectItem value="html">HTML</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}
