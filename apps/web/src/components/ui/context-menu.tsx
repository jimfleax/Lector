import { Check, ChevronRight, Copy } from "lucide-react";
import type * as React from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils.js";
import { usePortalContainer } from "./portal-container.js";

export interface ContextMenuActionItem {
  kind: "action";
  id: string;
  label: string;
  icon?: React.ReactNode;
  shortcut?: string;
  disabled?: boolean;
  destructive?: boolean;
  checked?: boolean;
  onSelect: () => void;
}

export interface ContextMenuSeparatorItem {
  kind: "separator";
  id: string;
}

export interface ContextMenuLabelItem {
  kind: "label";
  id: string;
  label: string;
}

export interface ContextMenuSubmenuItem {
  kind: "submenu";
  id: string;
  label: string;
  icon?: React.ReactNode;
  disabled?: boolean;
  items: ContextMenuItemDef[];
}

export type ContextMenuItemDef =
  ContextMenuActionItem | ContextMenuSeparatorItem | ContextMenuLabelItem | ContextMenuSubmenuItem;

export interface ContextMenuPoint {
  x: number;
  y: number;
}

export interface ContextMenuSize {
  width: number;
  height: number;
}

export interface ContextMenuViewport {
  width: number;
  height: number;
}

export interface ContextMenuPosition {
  left: number;
  top: number;
  maxHeight: number;
}

export interface OpenContextMenuOptions {
  items: readonly ContextMenuItemDef[];
  appendGlobal?: boolean;
  label?: string;
}

export interface ContextMenuEventLike {
  clientX: number;
  clientY: number;
  preventDefault?: () => void;
  stopPropagation?: () => void;
}

export interface ContextMenuContextValue {
  openContextMenu: (event: ContextMenuEventLike, options: OpenContextMenuOptions) => void;
  openContextMenuAt: (point: ContextMenuPoint, options: OpenContextMenuOptions) => void;
  closeContextMenu: () => void;
  isOpen: boolean;
}

export interface ContextMenuProviderProps {
  children: React.ReactNode;
  globalItems?: readonly ContextMenuItemDef[] | (() => readonly ContextMenuItemDef[]);
  disabled?: boolean;
}

export interface ContextMenuAreaProps
  extends Omit<React.HTMLAttributes<HTMLDivElement>, "onContextMenu"> {
  items?: readonly ContextMenuItemDef[];
  getItems?: (event: React.MouseEvent<HTMLDivElement>) => readonly ContextMenuItemDef[];
  appendGlobal?: boolean;
  label?: string;
  disabled?: boolean;
  onContextMenu?: React.MouseEventHandler<HTMLDivElement>;
}

const DEFAULT_MARGIN = 8;
const COPY_SELECTION_ID = "copy-selection";
const SUBMENU_GAP = 4;
const ESTIMATED_ROOT_SIZE: ContextMenuSize = { width: 224, height: 240 };
const ESTIMATED_SUBMENU_SIZE: ContextMenuSize = { width: 216, height: 180 };

export function computeContextMenuPosition(
  anchor: ContextMenuPoint,
  menuSize: ContextMenuSize,
  viewport: ContextMenuViewport,
  margin = DEFAULT_MARGIN,
): ContextMenuPosition {
  const safeMargin = Math.max(0, margin);
  const maxHeight = Math.min(
    Math.floor(viewport.height * 0.68),
    416,
    Math.max(120, viewport.height - safeMargin * 2),
  );
  const width = Math.max(0, menuSize.width);
  const effectiveHeight = Math.min(Math.max(0, menuSize.height), maxHeight);

  let left = anchor.x;
  if (left + width > viewport.width - safeMargin) {
    left = anchor.x - width;
  }
  const maxLeft = Math.max(safeMargin, viewport.width - width - safeMargin);
  left = Math.min(Math.max(left, safeMargin), maxLeft);

  let top = anchor.y;
  if (top + effectiveHeight > viewport.height - safeMargin) {
    top = anchor.y - effectiveHeight;
  }
  const maxTop = Math.max(safeMargin, viewport.height - effectiveHeight - safeMargin);
  top = Math.min(Math.max(top, safeMargin), maxTop);

  return {
    left: Math.round(left),
    top: Math.round(top),
    maxHeight,
  };
}

interface ElementLike {
  tagName?: string;
  isContentEditable?: boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => unknown;
  parentElement?: ElementLike | null;
}

function isEditableElement(el: ElementLike): boolean {
  const tag = typeof el.tagName === "string" ? el.tagName.toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA") {
    return true;
  }
  if (el.isContentEditable === true) {
    return true;
  }
  if (typeof el.getAttribute === "function") {
    const contentEditable = el.getAttribute("contenteditable");
    if (contentEditable === "" || contentEditable === "true") {
      return true;
    }
  }
  return false;
}

function hasNativeContextMenuAttr(el: ElementLike): boolean {
  if (typeof el.closest === "function") {
    if (el.closest('[data-native-context-menu="true"]')) {
      return true;
    }
    return false;
  }
  let current: ElementLike | null | undefined = el;
  while (current) {
    if (
      typeof current.getAttribute === "function" &&
      current.getAttribute("data-native-context-menu") === "true"
    ) {
      return true;
    }
    current = current.parentElement;
  }
  return false;
}

export function shouldAllowNativeContextMenu(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") {
    return false;
  }

  let current = target as ElementLike | null;
  if (typeof current?.tagName !== "string" && current?.parentElement) {
    current = current.parentElement;
  }
  if (!current) {
    return false;
  }

  if (typeof current.closest === "function") {
    if (isEditableElement(current)) {
      return true;
    }
    if (
      current.closest(
        'input, textarea, [contenteditable="true"], [contenteditable=""], [data-native-context-menu="true"]',
      )
    ) {
      return true;
    }
    return false;
  }

  let node: ElementLike | null | undefined = current;
  while (node) {
    if (isEditableElement(node) || hasNativeContextMenuAttr(node)) {
      return true;
    }
    node = node.parentElement;
  }
  return false;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) {
    return false;
  }

  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to execCommand fallback.
    }
  }

  if (typeof document === "undefined" || !document.body) {
    return false;
  }

  let textarea: HTMLTextAreaElement | null = null;
  try {
    textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.left = "-9999px";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    return typeof document.execCommand === "function" ? document.execCommand("copy") : false;
  } catch {
    return false;
  } finally {
    if (textarea?.parentNode) {
      textarea.parentNode.removeChild(textarea);
    }
  }
}

export function normalizeContextMenuItems(
  items: readonly ContextMenuItemDef[],
): ContextMenuItemDef[] {
  const result: ContextMenuItemDef[] = [];

  for (const item of items) {
    if (item.kind === "separator") {
      if (result.length === 0 || result[result.length - 1]?.kind === "separator") {
        continue;
      }
    }
    result.push(item);
  }

  while (result.length > 0 && result[result.length - 1]?.kind === "separator") {
    result.pop();
  }

  return result;
}

function getSelectedText(): string {
  if (typeof window === "undefined" || typeof window.getSelection !== "function") {
    return "";
  }
  return window.getSelection()?.toString().trim() ?? "";
}

function prependCopyIfSelected(items: readonly ContextMenuItemDef[]): ContextMenuItemDef[] {
  const selectedText = getSelectedText();
  if (!selectedText) {
    return [...items];
  }
  if (items.some((item) => item.id === COPY_SELECTION_ID)) {
    return [...items];
  }
  const copyItem: ContextMenuActionItem = {
    kind: "action",
    id: COPY_SELECTION_ID,
    label: "Copy",
    icon: <Copy className="size-4" strokeWidth={1.9} />,
    shortcut: "Ctrl+C",
    onSelect: () => {
      void copyTextToClipboard(selectedText);
    },
  };
  if (items.length === 0) {
    return [copyItem];
  }
  return [copyItem, { kind: "separator", id: `${COPY_SELECTION_ID}-separator` }, ...items];
}

function computeSubmenuPosition(
  triggerRect: DOMRect,
  menuSize: ContextMenuSize,
  viewport: ContextMenuViewport,
  margin = DEFAULT_MARGIN,
): ContextMenuPosition {
  const safeMargin = Math.max(0, margin);
  const maxHeight = Math.min(
    Math.floor(viewport.height * 0.68),
    416,
    Math.max(120, viewport.height - safeMargin * 2),
  );
  const width = Math.max(0, menuSize.width);
  const effectiveHeight = Math.min(Math.max(0, menuSize.height), maxHeight);

  let left = triggerRect.right + SUBMENU_GAP;
  if (left + width > viewport.width - safeMargin) {
    left = triggerRect.left - width - SUBMENU_GAP;
  }
  const maxLeft = Math.max(safeMargin, viewport.width - width - safeMargin);
  left = Math.min(Math.max(left, safeMargin), maxLeft);

  let top = triggerRect.top - 6;
  if (top + effectiveHeight > viewport.height - safeMargin) {
    top = viewport.height - safeMargin - effectiveHeight;
  }
  const maxTop = Math.max(safeMargin, viewport.height - effectiveHeight - safeMargin);
  top = Math.min(Math.max(top, safeMargin), maxTop);

  return {
    left: Math.round(left),
    top: Math.round(top),
    maxHeight,
  };
}

interface MenuState {
  anchor: ContextMenuPoint;
  items: ContextMenuItemDef[];
  label?: string | undefined;
}

interface SubmenuState {
  id: string;
  items: ContextMenuItemDef[];
  label: string;
  triggerRect: DOMRect;
  focusFirstOnOpen: boolean;
}

interface ScrollFadeState {
  top: boolean;
  bottom: boolean;
}

function measureScrollFade(el: HTMLElement | null): ScrollFadeState {
  if (!el) {
    return { top: false, bottom: false };
  }
  const maxScroll = el.scrollHeight - el.clientHeight;
  if (maxScroll <= 1) {
    return { top: false, bottom: false };
  }
  return {
    top: el.scrollTop > 1,
    bottom: el.scrollTop < maxScroll - 1,
  };
}

function getFocusableMenuItems(container: HTMLElement | null): HTMLElement[] {
  if (!container) {
    return [];
  }
  return Array.from(
    container.querySelectorAll<HTMLElement>(
      '[role="menuitem"]:not([aria-disabled="true"]):not(:disabled)',
    ),
  );
}

const ContextMenuContext = createContext<ContextMenuContextValue | null>(null);

export function ContextMenuProvider({
  children,
  globalItems,
  disabled = false,
}: ContextMenuProviderProps) {
  const [menuState, setMenuState] = useState<MenuState | null>(null);
  const [submenuState, setSubmenuState] = useState<SubmenuState | null>(null);
  const [rootPosition, setRootPosition] = useState<ContextMenuPosition | null>(null);
  const [submenuPosition, setSubmenuPosition] = useState<ContextMenuPosition | null>(null);
  const [rootFade, setRootFade] = useState<ScrollFadeState>({ top: false, bottom: false });
  const [submenuFade, setSubmenuFade] = useState<ScrollFadeState>({ top: false, bottom: false });
  const contextPortalContainer = usePortalContainer();
  const [fullscreenElement, setFullscreenElement] = useState<HTMLElement | null>(null);

  useEffect(() => {
    if (typeof document === "undefined") {
      return undefined;
    }
    const syncFullscreen = () => {
      const el = document.fullscreenElement;
      setFullscreenElement(el instanceof HTMLElement ? el : null);
    };
    syncFullscreen();
    document.addEventListener("fullscreenchange", syncFullscreen);
    return () => {
      document.removeEventListener("fullscreenchange", syncFullscreen);
    };
  }, []);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);
  const lastFocusedRef = useRef<HTMLElement | null>(null);
  const activeSubmenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const globalItemsRef = useRef(globalItems);
  globalItemsRef.current = globalItems;

  const resolveGlobalItems = useCallback((): readonly ContextMenuItemDef[] => {
    const source = globalItemsRef.current;
    if (!source) {
      return [];
    }
    return typeof source === "function" ? source() : source;
  }, []);

  const closeMenu = useCallback((restoreFocus: boolean) => {
    const previous = lastFocusedRef.current;
    lastFocusedRef.current = null;
    activeSubmenuTriggerRef.current = null;
    setSubmenuState(null);
    setSubmenuPosition(null);
    setMenuState(null);
    setRootPosition(null);
    setRootFade({ top: false, bottom: false });
    setSubmenuFade({ top: false, bottom: false });

    if (restoreFocus && previous?.isConnected && typeof previous.focus === "function") {
      requestAnimationFrame(() => {
        previous.focus({ preventScroll: true });
      });
    }
  }, []);

  const closeContextMenu = useCallback(() => {
    closeMenu(false);
  }, [closeMenu]);

  const buildItems = useCallback(
    (scopedItems: readonly ContextMenuItemDef[], appendGlobal: boolean, includeCopy: boolean) => {
      const base = includeCopy ? prependCopyIfSelected(scopedItems) : [...scopedItems];
      const extra = appendGlobal ? resolveGlobalItems() : [];
      if (extra.length === 0) {
        return normalizeContextMenuItems(base);
      }
      if (base.length === 0) {
        return normalizeContextMenuItems(extra);
      }
      return normalizeContextMenuItems([
        ...base,
        { kind: "separator", id: "context-menu-global-separator" },
        ...extra,
      ]);
    },
    [resolveGlobalItems],
  );

  const openWithAnchor = useCallback(
    (anchor: ContextMenuPoint, items: ContextMenuItemDef[], label?: string) => {
      if (disabled || items.length === 0) {
        return;
      }
      if (typeof document !== "undefined" && document.activeElement instanceof HTMLElement) {
        const insideMenu =
          rootRef.current?.contains(document.activeElement) ||
          submenuRef.current?.contains(document.activeElement);
        if (!insideMenu) {
          lastFocusedRef.current = document.activeElement;
        }
      }
      setSubmenuState(null);
      setSubmenuPosition(null);
      activeSubmenuTriggerRef.current = null;
      setMenuState({ anchor, items, label });
    },
    [disabled],
  );

  const openContextMenu = useCallback(
    (event: ContextMenuEventLike, options: OpenContextMenuOptions) => {
      if (disabled) {
        return;
      }
      const items = buildItems(options.items, options.appendGlobal ?? true, true);
      if (items.length === 0) {
        return;
      }
      event.preventDefault?.();
      event.stopPropagation?.();
      openWithAnchor({ x: event.clientX, y: event.clientY }, items, options.label);
    },
    [buildItems, disabled, openWithAnchor],
  );

  const openContextMenuAt = useCallback(
    (point: ContextMenuPoint, options: OpenContextMenuOptions) => {
      if (disabled) {
        return;
      }
      const items = buildItems(options.items, options.appendGlobal ?? true, true);
      if (items.length === 0) {
        return;
      }
      openWithAnchor(point, items, options.label);
    },
    [buildItems, disabled, openWithAnchor],
  );

  // Global document contextmenu listener for fallback items & copy selection
  useEffect(() => {
    if (disabled || typeof document === "undefined") {
      return;
    }
    const handleContextMenu = (event: MouseEvent) => {
      if (event.defaultPrevented || shouldAllowNativeContextMenu(event.target)) {
        return;
      }
      const items = buildItems([], true, true);
      if (items.length === 0) {
        return;
      }
      event.preventDefault();
      openWithAnchor({ x: event.clientX, y: event.clientY }, items);
    };
    document.addEventListener("contextmenu", handleContextMenu);
    return () => document.removeEventListener("contextmenu", handleContextMenu);
  }, [buildItems, disabled, openWithAnchor]);

  // Position root menu on open / resize
  useLayoutEffect(() => {
    if (!menuState || typeof window === "undefined") {
      return;
    }
    const el = rootRef.current;
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const measured = el
      ? { width: el.offsetWidth || ESTIMATED_ROOT_SIZE.width, height: el.scrollHeight }
      : ESTIMATED_ROOT_SIZE;
    setRootPosition(computeContextMenuPosition(menuState.anchor, measured, viewport));
    if (el) {
      el.scrollTop = 0;
      setRootFade(measureScrollFade(el));
      el.focus({ preventScroll: true });
    }
  }, [menuState]);

  // Refresh root fade state once maxHeight is applied
  useLayoutEffect(() => {
    if (!menuState || !rootPosition || !rootRef.current) {
      return;
    }
    setRootFade(measureScrollFade(rootRef.current));
  }, [menuState, rootPosition]);

  // Position submenu on open
  useLayoutEffect(() => {
    if (!submenuState || typeof window === "undefined") {
      return;
    }
    const el = submenuRef.current;
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    const measured = el
      ? { width: el.offsetWidth || ESTIMATED_SUBMENU_SIZE.width, height: el.scrollHeight }
      : ESTIMATED_SUBMENU_SIZE;
    setSubmenuPosition(computeSubmenuPosition(submenuState.triggerRect, measured, viewport));
    if (el) {
      el.scrollTop = 0;
      setSubmenuFade(measureScrollFade(el));
      if (submenuState.focusFirstOnOpen) {
        const firstItem = getFocusableMenuItems(el)[0];
        if (firstItem) {
          firstItem.focus({ preventScroll: true });
          firstItem.scrollIntoView({ block: "nearest" });
        } else {
          el.focus({ preventScroll: true });
        }
      }
    }
  }, [submenuState]);

  // Refresh submenu fade state once maxHeight is applied
  useLayoutEffect(() => {
    if (!submenuState || !submenuPosition || !submenuRef.current) {
      return;
    }
    setSubmenuFade(measureScrollFade(submenuRef.current));
  }, [submenuState, submenuPosition]);

  // Global dismissal listeners while menu is open
  useEffect(() => {
    if (!menuState || typeof window === "undefined" || typeof document === "undefined") {
      return;
    }

    const isInsideMenu = (target: EventTarget | null): boolean => {
      if (!(target instanceof Node)) {
        return false;
      }
      return Boolean(rootRef.current?.contains(target) || submenuRef.current?.contains(target));
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (!isInsideMenu(event.target)) {
        closeMenu(false);
      }
    };

    const handleScroll = (event: Event) => {
      if (!isInsideMenu(event.target)) {
        closeMenu(false);
      }
    };

    const handleClose = () => {
      closeMenu(false);
    };

    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleClose);
    window.addEventListener("blur", handleClose);
    window.addEventListener("popstate", handleClose);
    window.addEventListener("hashchange", handleClose);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleClose);
      window.removeEventListener("blur", handleClose);
      window.removeEventListener("popstate", handleClose);
      window.removeEventListener("hashchange", handleClose);
    };
  }, [closeMenu, menuState]);

  const openSubmenuForItem = useCallback(
    (item: ContextMenuSubmenuItem, trigger: HTMLButtonElement, focusFirstOnOpen: boolean) => {
      if (item.disabled) {
        return;
      }
      const normalized = normalizeContextMenuItems(item.items);
      activeSubmenuTriggerRef.current = trigger;
      setSubmenuState({
        id: item.id,
        items: normalized,
        label: item.label,
        triggerRect: trigger.getBoundingClientRect(),
        focusFirstOnOpen,
      });
    },
    [],
  );

  const handleSelectAction = useCallback(
    (item: ContextMenuActionItem) => {
      if (item.disabled) {
        return;
      }
      closeMenu(false);
      item.onSelect();
    },
    [closeMenu],
  );

  const handleMenuKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDivElement>, isSubmenu: boolean) => {
      const container = isSubmenu ? submenuRef.current : rootRef.current;
      const items = getFocusableMenuItems(container);
      const active = document.activeElement as HTMLElement | null;
      const currentIndex = active ? items.indexOf(active) : -1;

      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        if (isSubmenu) {
          const trigger = activeSubmenuTriggerRef.current;
          setSubmenuState(null);
          setSubmenuPosition(null);
          trigger?.focus({ preventScroll: true });
        } else {
          closeMenu(true);
        }
        return;
      }

      if (event.key === "ArrowLeft" && isSubmenu) {
        event.preventDefault();
        event.stopPropagation();
        const trigger = activeSubmenuTriggerRef.current;
        setSubmenuState(null);
        setSubmenuPosition(null);
        trigger?.focus({ preventScroll: true });
        return;
      }

      if (event.key === "ArrowDown") {
        event.preventDefault();
        if (items.length === 0) {
          return;
        }
        const nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % items.length;
        const next = items[nextIndex];
        next?.focus({ preventScroll: true });
        next?.scrollIntoView({ block: "nearest" });
        return;
      }

      if (event.key === "ArrowUp") {
        event.preventDefault();
        if (items.length === 0) {
          return;
        }
        const prevIndex =
          currentIndex < 0 ? items.length - 1 : (currentIndex - 1 + items.length) % items.length;
        const prev = items[prevIndex];
        prev?.focus({ preventScroll: true });
        prev?.scrollIntoView({ block: "nearest" });
        return;
      }

      if (event.key === "Home") {
        event.preventDefault();
        const first = items[0];
        first?.focus({ preventScroll: true });
        first?.scrollIntoView({ block: "nearest" });
        return;
      }

      if (event.key === "End") {
        event.preventDefault();
        const last = items[items.length - 1];
        last?.focus({ preventScroll: true });
        last?.scrollIntoView({ block: "nearest" });
        return;
      }

      if (event.key === "Tab") {
        closeMenu(false);
      }
    },
    [closeMenu],
  );

  const renderMenuItems = (items: readonly ContextMenuItemDef[], isSubmenu: boolean) =>
    items.map((item) => {
      if (item.kind === "separator") {
        return (
          <hr
            key={item.id}
            data-slot="context-menu-separator"
            className="my-1 h-px border-0 bg-[var(--border)]"
          />
        );
      }

      if (item.kind === "label") {
        return (
          <div
            key={item.id}
            data-slot="context-menu-label"
            className="px-2.5 py-1.5 text-[0.75rem] font-medium text-[var(--muted-foreground)] select-none"
          >
            {item.label}
          </div>
        );
      }

      if (item.kind === "submenu") {
        const isActiveSubmenu = !isSubmenu && submenuState?.id === item.id;
        return (
          <button
            key={item.id}
            type="button"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={isActiveSubmenu}
            aria-disabled={item.disabled || undefined}
            disabled={item.disabled}
            data-slot="context-menu-submenu-trigger"
            className={cn(
              "relative flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-[9px] px-2.5 py-2 pointer-coarse:py-2.5 text-left text-[0.84rem] text-[var(--popover-foreground)] outline-none select-none transition-colors",
              "hover:bg-[var(--surface-hover)] focus:bg-[var(--surface-hover)] focus-visible:bg-[var(--surface-hover)] focus-visible:outline-none",
              "disabled:pointer-events-none disabled:opacity-50",
              isActiveSubmenu && "bg-[var(--surface-hover)]",
            )}
            onMouseEnter={(event) => {
              if (!isSubmenu && !item.disabled) {
                openSubmenuForItem(item, event.currentTarget, false);
              }
            }}
            onFocus={(event) => {
              if (!isSubmenu && !item.disabled && submenuState?.id !== item.id) {
                openSubmenuForItem(item, event.currentTarget, false);
              }
            }}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (!isSubmenu && !item.disabled) {
                openSubmenuForItem(item, event.currentTarget, true);
              }
            }}
            onKeyDown={(event) => {
              if (
                !isSubmenu &&
                (event.key === "ArrowRight" || event.key === "Enter" || event.key === " ")
              ) {
                event.preventDefault();
                event.stopPropagation();
                openSubmenuForItem(item, event.currentTarget, true);
              }
            }}
          >
            <span className="flex min-w-0 items-center gap-2.5">
              {item.icon ? (
                <span className="flex size-4 shrink-0 items-center justify-center text-[var(--muted-foreground)]">
                  {item.icon}
                </span>
              ) : null}
              <span className="truncate">{item.label}</span>
            </span>
            <ChevronRight
              className="size-3.5 shrink-0 text-[var(--muted-foreground)]"
              strokeWidth={2}
            />
          </button>
        );
      }

      return (
        <button
          key={item.id}
          type="button"
          role="menuitem"
          aria-disabled={item.disabled || undefined}
          disabled={item.disabled}
          data-slot="context-menu-item"
          data-destructive={item.destructive ? "true" : undefined}
          className={cn(
            "relative flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-[9px] px-2.5 py-2 pointer-coarse:py-2.5 text-left text-[0.84rem] text-[var(--popover-foreground)] outline-none select-none transition-colors",
            "hover:bg-[var(--surface-hover)] focus:bg-[var(--surface-hover)] focus-visible:bg-[var(--surface-hover)] focus-visible:outline-none",
            "disabled:pointer-events-none disabled:opacity-50",
            item.destructive && "text-[var(--destructive)]",
          )}
          onMouseEnter={() => {
            if (!isSubmenu && submenuState) {
              setSubmenuState(null);
              setSubmenuPosition(null);
              activeSubmenuTriggerRef.current = null;
            }
          }}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            handleSelectAction(item);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              event.stopPropagation();
              handleSelectAction(item);
            }
          }}
        >
          <span className="flex min-w-0 items-center gap-2.5">
            {item.icon ? (
              <span
                className={cn(
                  "flex size-4 shrink-0 items-center justify-center",
                  item.destructive ? "text-[var(--destructive)]" : "text-[var(--muted-foreground)]",
                )}
              >
                {item.icon}
              </span>
            ) : null}
            <span className="truncate">{item.label}</span>
          </span>
          <span className="flex shrink-0 items-center gap-2">
            {item.shortcut ? (
              <span className="text-[0.72rem] tracking-tight text-[var(--muted-foreground)]">
                {item.shortcut}
              </span>
            ) : null}
            {item.checked ? (
              <Check className="size-3.5 text-[var(--ns-accent)]" strokeWidth={2.25} />
            ) : null}
          </span>
        </button>
      );
    });

  const contextValue = useMemo<ContextMenuContextValue>(
    () => ({
      openContextMenu,
      openContextMenuAt,
      closeContextMenu,
      isOpen: menuState !== null,
    }),
    [closeContextMenu, menuState, openContextMenu, openContextMenuAt],
  );

  const portalTarget =
    contextPortalContainer ??
    (typeof document !== "undefined"
      ? fullscreenElement && fullscreenElement !== document.documentElement
        ? fullscreenElement
        : document.body
      : null);

  return (
    <ContextMenuContext.Provider value={contextValue}>
      {children}
      {menuState && portalTarget
        ? createPortal(
            <>
              <div
                ref={rootRef}
                role="menu"
                tabIndex={-1}
                aria-label={menuState.label ?? "Context menu"}
                data-slot="context-menu-content"
                className={cn(
                  "lector-popover-surface lector-context-menu-scroll fixed z-[70] min-w-[13rem] max-w-[min(17rem,calc(100vw-16px))] overflow-y-auto overscroll-contain rounded-[14px] p-1.5 font-sans text-[var(--popover-foreground)] outline-none",
                )}
                style={{
                  left: rootPosition?.left ?? menuState.anchor.x,
                  top: rootPosition?.top ?? menuState.anchor.y,
                  maxHeight: rootPosition?.maxHeight ?? 416,
                  visibility: rootPosition ? "visible" : "hidden",
                }}
                onContextMenu={(event) => event.preventDefault()}
                onScroll={(event) => setRootFade(measureScrollFade(event.currentTarget))}
                onKeyDown={(event) => handleMenuKeyDown(event, false)}
              >
                <div
                  aria-hidden="true"
                  className={cn(
                    "pointer-events-none sticky top-0 z-10 -mx-1.5 -mt-1.5 mb-[-16px] h-4 rounded-t-[14px] bg-gradient-to-b from-[var(--popover)] to-transparent transition-opacity duration-150",
                    rootFade.top ? "opacity-100" : "opacity-0",
                  )}
                />
                {renderMenuItems(menuState.items, false)}
                <div
                  aria-hidden="true"
                  className={cn(
                    "pointer-events-none sticky bottom-0 z-10 -mx-1.5 -mb-1.5 mt-[-16px] h-4 rounded-b-[14px] bg-gradient-to-t from-[var(--popover)] to-transparent transition-opacity duration-150",
                    rootFade.bottom ? "opacity-100" : "opacity-0",
                  )}
                />
              </div>

              {submenuState ? (
                <div
                  ref={submenuRef}
                  role="menu"
                  tabIndex={-1}
                  aria-label={submenuState.label}
                  data-slot="context-menu-subcontent"
                  className={cn(
                    "lector-popover-surface lector-context-menu-scroll fixed z-[71] min-w-[12rem] max-w-[min(17rem,calc(100vw-16px))] overflow-y-auto overscroll-contain rounded-[14px] p-1.5 font-sans text-[var(--popover-foreground)] outline-none",
                  )}
                  style={{
                    left: submenuPosition?.left ?? submenuState.triggerRect.right + SUBMENU_GAP,
                    top: submenuPosition?.top ?? submenuState.triggerRect.top,
                    maxHeight: submenuPosition?.maxHeight ?? 416,
                    visibility: submenuPosition ? "visible" : "hidden",
                  }}
                  onContextMenu={(event) => event.preventDefault()}
                  onScroll={(event) => setSubmenuFade(measureScrollFade(event.currentTarget))}
                  onKeyDown={(event) => handleMenuKeyDown(event, true)}
                >
                  <div
                    aria-hidden="true"
                    className={cn(
                      "pointer-events-none sticky top-0 z-10 -mx-1.5 -mt-1.5 mb-[-16px] h-4 rounded-t-[14px] bg-gradient-to-b from-[var(--popover)] to-transparent transition-opacity duration-150",
                      submenuFade.top ? "opacity-100" : "opacity-0",
                    )}
                  />
                  {renderMenuItems(submenuState.items, true)}
                  <div
                    aria-hidden="true"
                    className={cn(
                      "pointer-events-none sticky bottom-0 z-10 -mx-1.5 -mb-1.5 mt-[-16px] h-4 rounded-b-[14px] bg-gradient-to-t from-[var(--popover)] to-transparent transition-opacity duration-150",
                      submenuFade.bottom ? "opacity-100" : "opacity-0",
                    )}
                  />
                </div>
              ) : null}
            </>,
            portalTarget,
          )
        : null}
    </ContextMenuContext.Provider>
  );
}

export function useContextMenu(): ContextMenuContextValue {
  const ctx = useContext(ContextMenuContext);
  if (!ctx) {
    throw new Error("useContextMenu must be used within a ContextMenuProvider");
  }
  return ctx;
}

export function ContextMenuArea({
  items,
  getItems,
  appendGlobal = true,
  label,
  disabled = false,
  className,
  onContextMenu,
  children,
  ...props
}: ContextMenuAreaProps) {
  const { openContextMenu } = useContextMenu();

  const handleContextMenu = useCallback<React.MouseEventHandler<HTMLDivElement>>(
    (event) => {
      onContextMenu?.(event);
      if (event.defaultPrevented || disabled || shouldAllowNativeContextMenu(event.target)) {
        return;
      }
      const resolved = getItems ? getItems(event) : (items ?? []);
      if (resolved.length === 0) {
        return;
      }
      openContextMenu(event, {
        items: resolved,
        appendGlobal,
        ...(label !== undefined ? { label } : {}),
      });
    },
    [appendGlobal, disabled, getItems, items, label, onContextMenu, openContextMenu],
  );

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: passive contextmenu scoping wrapper
    <div
      data-slot="context-menu-area"
      className={className ?? "contents"}
      onContextMenu={handleContextMenu}
      {...props}
    >
      {children}
    </div>
  );
}
