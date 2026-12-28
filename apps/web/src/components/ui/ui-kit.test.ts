import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Badge, badgeVariants } from "./badge.js";
import { Button, buttonVariants } from "./button.js";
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
import { CountUp, Reveal, StaggerItem, StaggerList } from "./motion-primitives.js";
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./tabs.js";
import { Textarea } from "./textarea.js";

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
});
