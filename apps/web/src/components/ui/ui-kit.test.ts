import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogOverlay,
  AlertDialogPortal,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "./alert-dialog.js";
import { Badge, badgeVariants } from "./badge.js";
import { Button, buttonVariants } from "./button.js";
import { Checkbox } from "./checkbox.js";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
} from "./dialog.js";
import { Input } from "./input.js";
import { Label } from "./label.js";
import { CountUp, Reveal, StaggerItem, StaggerList } from "./motion-primitives.js";
import { Progress } from "./progress.js";
import { RadioGroup, RadioGroupItem } from "./radio-group.js";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
} from "./select.js";
import { Separator } from "./separator.js";
import { Skeleton } from "./skeleton.js";
import { Slider } from "./slider.js";
import { Switch } from "./switch.js";
import {
  Table,
  TableBody,
  TableCaption,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from "./table.js";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs.js";
import { Textarea } from "./textarea.js";
import { ToggleGroup, ToggleGroupItem } from "./toggle-group.js";

describe("Neo-Swiss UI kit", () => {
  describe("Button", () => {
    it("renders default and variant styles with rounded-[12px] and tabular-nums", () => {
      const defaultHtml = renderToStaticMarkup(createElement(Button, null, "Continue"));
      expect(defaultHtml).toContain('data-slot="button"');
      expect(defaultHtml).toContain("rounded-[12px]");
      expect(defaultHtml).toContain("tabular-nums");
      expect(defaultHtml).toContain("Continue");

      const secondaryClasses = buttonVariants({ variant: "secondary", size: "sm" });
      expect(secondaryClasses).toContain("bg-[var(--surface-soft)]");
      expect(secondaryClasses).toContain("h-8");

      const ghostClasses = buttonVariants({ variant: "ghost", size: "lg" });
      expect(ghostClasses).toContain("bg-transparent");
      expect(ghostClasses).toContain("h-11");

      const destructiveClasses = buttonVariants({ variant: "destructive" });
      expect(destructiveClasses).toContain("bg-[var(--destructive)]");

      const outlineClasses = buttonVariants({ variant: "outline", size: "icon" });
      expect(outlineClasses).toContain("border");
      expect(outlineClasses).toContain("size-9");

      const linkClasses = buttonVariants({ variant: "link" });
      expect(linkClasses).toContain("underline-offset-4");
    });

    it("supports disabled state and custom className", () => {
      const html = renderToStaticMarkup(
        createElement(Button, { disabled: true, className: "w-full" }, "Saving"),
      );
      expect(html).toContain("disabled");
      expect(html).toContain("w-full");
    });
  });

  describe("Badge", () => {
    it("renders soft tonal variants", () => {
      const neutralHtml = renderToStaticMarkup(createElement(Badge, null, "EPUB"));
      expect(neutralHtml).toContain('data-slot="badge"');
      expect(neutralHtml).toContain("bg-[var(--surface-soft)]");
      expect(neutralHtml).toContain("EPUB");

      expect(badgeVariants({ variant: "accent" })).toContain("bg-[var(--sidebar-active)]");
      expect(badgeVariants({ variant: "success" })).toContain("bg-[var(--success-soft)]");
      expect(badgeVariants({ variant: "warning" })).toContain("bg-[var(--warning-soft)]");
      expect(badgeVariants({ variant: "destructive" })).toContain("bg-[var(--destructive-soft)]");
    });
  });

  describe("Form & feedback primitives", () => {
    it("renders tonal Input, Textarea, Skeleton, and Separator", () => {
      const inputHtml = renderToStaticMarkup(
        createElement(Input, { placeholder: "Search books", "aria-label": "Search" }),
      );
      expect(inputHtml).toContain('data-slot="input"');
      expect(inputHtml).toContain("bg-[var(--surface-soft)]");
      expect(inputHtml).not.toContain("sm:px-");
      expect(inputHtml).not.toContain("sm:py-");
      expect(inputHtml).not.toContain("sm:h-");

      const iconSearchInputHtml = renderToStaticMarkup(
        createElement(Input, { className: "pl-10 pr-8", "aria-label": "Search terms" }),
      );
      expect(iconSearchInputHtml).toContain("pl-10");
      expect(iconSearchInputHtml).toContain("pr-8");
      expect(iconSearchInputHtml).not.toContain("sm:px-");

      const textareaHtml = renderToStaticMarkup(
        createElement(Textarea, { placeholder: "Write a note", rows: 3 }),
      );
      expect(textareaHtml).toContain('data-slot="textarea"');
      expect(textareaHtml).toContain("bg-[var(--surface-soft)]");

      const skeletonHtml = renderToStaticMarkup(createElement(Skeleton, { className: "h-4 w-24" }));
      expect(skeletonHtml).toContain('data-slot="skeleton"');
      expect(skeletonHtml).toContain("animate-pulse");

      const sepHtml = renderToStaticMarkup(createElement(Separator, null));
      expect(sepHtml).toContain('data-slot="separator"');
    });
  });

  describe("Motion primitives", () => {
    it("renders Reveal, StaggerList, StaggerItem, and CountUp safely in SSR", () => {
      const revealHtml = renderToStaticMarkup(createElement(Reveal, null, "Quiet entrance"));
      expect(revealHtml).toContain("Quiet entrance");

      const listHtml = renderToStaticMarkup(
        createElement(
          StaggerList,
          null,
          createElement(StaggerItem, null, "Chapter 1"),
          createElement(StaggerItem, null, "Chapter 2"),
        ),
      );
      expect(listHtml).toContain("Chapter 1");
      expect(listHtml).toContain("Chapter 2");

      const countHtml = renderToStaticMarkup(
        createElement(CountUp, { value: 124, suffix: " pages" }),
      );
      expect(countHtml).toContain("tabular-nums");
      expect(countHtml).toContain("124 pages");
    });
  });

  describe("Radix wrapper exports", () => {
    it("exports Dialog, Tabs, Switch, Select, Slider, and Separator components", () => {
      const allExports = [
        Dialog,
        DialogTrigger,
        DialogPortal,
        DialogOverlay,
        DialogContent,
        DialogHeader,
        DialogFooter,
        DialogTitle,
        DialogDescription,
        DialogClose,
        Tabs,
        TabsList,
        TabsTrigger,
        TabsContent,
        Switch,
        Select,
        SelectGroup,
        SelectValue,
        SelectTrigger,
        SelectContent,
        SelectLabel,
        SelectItem,
        SelectSeparator,
        Slider,
        Separator,
      ];
      for (const component of allExports) {
        expect(component).toBeDefined();
      }

      const switchHtml = renderToStaticMarkup(
        createElement(Switch, { "aria-label": "Dark mode", checked: true }),
      );
      expect(switchHtml).toContain('data-slot="switch"');
      expect(switchHtml).toContain('role="switch"');

      const tabsHtml = renderToStaticMarkup(
        createElement(
          Tabs,
          { defaultValue: "overview" },
          createElement(
            TabsList,
            null,
            createElement(TabsTrigger, { value: "overview" }, "Overview"),
          ),
          createElement(TabsContent, { value: "overview" }, "Summary"),
        ),
      );
      expect(tabsHtml).toContain('data-slot="tabs"');
      expect(tabsHtml).toContain("Overview");
      expect(tabsHtml).toContain("Summary");
    });
  });

  describe("Table and Progress primitives", () => {
    it("renders semantic Table structure with data-slot attributes", () => {
      const html = renderToStaticMarkup(
        createElement(
          Table,
          null,
          createElement(TableCaption, null, "Downloads"),
          createElement(
            TableHeader,
            null,
            createElement(
              TableRow,
              null,
              createElement(TableHead, null, "Status"),
              createElement(TableHead, { className: "text-right" }, "Size"),
            ),
          ),
          createElement(
            TableBody,
            null,
            createElement(
              TableRow,
              null,
              createElement(TableCell, null, "Ready"),
              createElement(TableCell, { className: "text-right" }, "2.0 KB"),
            ),
          ),
          createElement(
            TableFooter,
            null,
            createElement(TableRow, null, createElement(TableCell, null, "1 file")),
          ),
        ),
      );
      expect(html).toContain('data-slot="table-container"');
      expect(html).toContain('data-slot="table"');
      expect(html).toContain('data-slot="table-header"');
      expect(html).toContain('data-slot="table-body"');
      expect(html).toContain('data-slot="table-footer"');
      expect(html).toContain('data-slot="table-row"');
      expect(html).toContain('data-slot="table-head"');
      expect(html).toContain('data-slot="table-cell"');
      expect(html).toContain('data-slot="table-caption"');
      expect(html).toContain("Ready");
      expect(html).toContain("2.0 KB");
    });

    it("renders Progress with clamped value and accessible progressbar role", () => {
      const midHtml = renderToStaticMarkup(
        createElement(Progress, { value: 42, "aria-label": "Reading progress" }),
      );
      expect(midHtml).toContain('data-slot="progress"');
      expect(midHtml).toContain('role="progressbar"');
      expect(midHtml).toContain('aria-valuenow="42"');
      expect(midHtml).toContain('aria-valuemin="0"');
      expect(midHtml).toContain('aria-valuemax="100"');
      expect(midHtml).toContain('aria-label="Reading progress"');
      expect(midHtml).toContain('data-slot="progress-indicator"');

      const clampedHighHtml = renderToStaticMarkup(createElement(Progress, { value: 150 }));
      expect(clampedHighHtml).toContain('aria-valuenow="100"');

      const clampedLowHtml = renderToStaticMarkup(createElement(Progress, { value: -10 }));
      expect(clampedLowHtml).toContain('aria-valuenow="0"');
    });
  });

  describe("AlertDialog, Checkbox, RadioGroup, Label, and ToggleGroup primitives", () => {
    it("exports AlertDialog parts and renders accessible Checkbox, RadioGroup, Label, and ToggleGroup", () => {
      for (const component of [
        AlertDialog,
        AlertDialogTrigger,
        AlertDialogPortal,
        AlertDialogOverlay,
        AlertDialogContent,
        AlertDialogHeader,
        AlertDialogFooter,
        AlertDialogTitle,
        AlertDialogDescription,
        AlertDialogAction,
        AlertDialogCancel,
      ]) {
        expect(component).toBeDefined();
      }

      const checkboxHtml = renderToStaticMarkup(
        createElement(Checkbox, { "aria-label": "Accept", checked: true }),
      );
      expect(checkboxHtml).toContain('data-slot="checkbox"');
      expect(checkboxHtml).toContain('role="checkbox"');
      expect(checkboxHtml).toContain('aria-checked="true"');

      const radioHtml = renderToStaticMarkup(
        createElement(
          RadioGroup,
          { value: "7", "aria-label": "Retention" },
          createElement(RadioGroupItem, { value: "3", "aria-label": "3 days" }),
          createElement(RadioGroupItem, { value: "7", "aria-label": "7 days" }),
        ),
      );
      expect(radioHtml).toContain('data-slot="radio-group"');
      expect(radioHtml).toContain('role="radiogroup"');
      expect(radioHtml).toContain('data-slot="radio-group-item"');
      expect(radioHtml).toContain('role="radio"');
      expect(radioHtml).toContain('aria-checked="true"');

      const labelHtml = renderToStaticMarkup(createElement(Label, { htmlFor: "f1" }, "Book"));
      expect(labelHtml).toContain('data-slot="label"');
      expect(labelHtml).toContain('for="f1"');

      const toggleHtml = renderToStaticMarkup(
        createElement(
          ToggleGroup,
          { type: "single", value: "minutes", "aria-label": "Metric" },
          createElement(ToggleGroupItem, { value: "minutes" }, "Minutes"),
          createElement(ToggleGroupItem, { value: "pages" }, "Pages"),
        ),
      );
      expect(toggleHtml).toContain('data-slot="toggle-group"');
      expect(toggleHtml).toContain('data-slot="toggle-group-item"');
      expect(toggleHtml).toContain('aria-checked="true"');
      expect(toggleHtml).toContain("Minutes");
    });
  });
});
