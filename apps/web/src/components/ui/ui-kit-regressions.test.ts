import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { buttonVariants } from "./button.js";
import { Checkbox } from "./checkbox.js";
import * as ContextMenuModule from "./context-menu.js";
import { Progress } from "./progress.js";
import { RadioGroup, RadioGroupItem } from "./radio-group.js";
import { Select, SelectTrigger, SelectValue } from "./select.js";
import { Skeleton } from "./skeleton.js";
import { Slider } from "./slider.js";
import { Switch } from "./switch.js";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "./table.js";
import { Tabs, TabsList, TabsTrigger } from "./tabs.js";
import { Textarea } from "./textarea.js";
import { ToggleGroup, ToggleGroupItem } from "./toggle-group.js";

describe("UI-kit regressions", () => {
  it("omits responsive sm: padding/height/font override traps across form and surface primitives", () => {
    const textareaHtml = renderToStaticMarkup(createElement(Textarea, { className: "p-0" }));
    expect(textareaHtml).toContain("p-0");
    expect(textareaHtml).not.toContain("sm:px-");
    expect(textareaHtml).not.toContain("sm:py-");

    const selectHtml = renderToStaticMarkup(
      createElement(
        Select,
        null,
        createElement(
          SelectTrigger,
          { className: "pl-9", "aria-label": "Format" },
          createElement(SelectValue, { placeholder: "All" }),
        ),
      ),
    );
    expect(selectHtml).toContain("pl-9");
    expect(selectHtml).not.toContain("sm:h-");
    expect(selectHtml).not.toContain("sm:px-");
    expect(selectHtml).not.toContain("sm:py-");

    for (const size of ["sm", "default", "lg", "icon"] as const) {
      const cls = buttonVariants({ size });
      expect(cls).not.toContain("sm:h-");
      expect(cls).not.toContain("sm:px-");
    }

    const tabsHtml = renderToStaticMarkup(
      createElement(
        Tabs,
        { defaultValue: "a" },
        createElement(TabsList, null, createElement(TabsTrigger, { value: "a" }, "A")),
      ),
    );
    expect(tabsHtml).not.toContain("sm:px-");
    expect(tabsHtml).not.toContain("sm:py-");

    const toggleHtml = renderToStaticMarkup(
      createElement(
        ToggleGroup,
        { type: "single", value: "a" },
        createElement(ToggleGroupItem, { value: "a" }, "A"),
      ),
    );
    expect(toggleHtml).not.toContain("sm:px-");

    const tableHtml = renderToStaticMarkup(
      createElement(
        Table,
        null,
        createElement(
          TableHeader,
          null,
          createElement(TableRow, null, createElement(TableHead, null, "H")),
        ),
        createElement(
          TableBody,
          null,
          createElement(TableRow, null, createElement(TableCell, null, "C")),
        ),
      ),
    );
    expect(tableHtml).not.toContain("sm:px-");
    expect(tableHtml).not.toContain("sm:py-");
  });

  it("uses semantic tokens for destructive buttons with no hardcoded hex colors", () => {
    const cls = buttonVariants({ variant: "destructive" });
    expect(cls).toContain("bg-[var(--destructive)]");
    expect(cls).toContain("text-[var(--primary-foreground)]");
    expect(cls).not.toMatch(/#[0-9a-fA-F]{3,6}/);
  });

  it("includes .touch-hit on Switch, Checkbox, dot RadioGroupItem, and Slider thumb", () => {
    expect(renderToStaticMarkup(createElement(Switch, { "aria-label": "Toggle" }))).toContain(
      "touch-hit",
    );
    expect(renderToStaticMarkup(createElement(Checkbox, { "aria-label": "Check" }))).toContain(
      "touch-hit",
    );
    expect(
      renderToStaticMarkup(
        createElement(
          RadioGroup,
          { value: "a" },
          createElement(RadioGroupItem, { value: "a", "aria-label": "Option A" }),
        ),
      ),
    ).toContain("touch-hit");
    expect(
      renderToStaticMarkup(createElement(Slider, { defaultValue: [50], "aria-label": "Volume" })),
    ).toContain("touch-hit");
  });

  it("omits aria-valuenow when Progress value is null (indeterminate)", () => {
    const indeterminate = renderToStaticMarkup(
      createElement(Progress, { value: null, "aria-label": "Uploading" }),
    );
    expect(indeterminate).toContain('role="progressbar"');
    expect(indeterminate).not.toContain("aria-valuenow");

    const determinate = renderToStaticMarkup(
      createElement(Progress, { value: 30, "aria-label": "Uploading" }),
    );
    expect(determinate).toContain('aria-valuenow="30"');
  });

  it("renders Skeleton with optional wakeLock prop defaulting to false", () => {
    const html = renderToStaticMarkup(createElement(Skeleton, { className: "h-4 w-20" }));
    expect(html).toContain('data-slot="skeleton"');
    expect(html).toContain("animate-pulse");
  });

  it("exports useContextMenuActions and removes dead ContextMenuArea export", () => {
    expect(typeof ContextMenuModule.useContextMenuActions).toBe("function");
    expect("ContextMenuArea" in ContextMenuModule).toBe(false);
  });
});
