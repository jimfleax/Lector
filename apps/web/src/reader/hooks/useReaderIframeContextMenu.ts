import { useEffect } from "react";
import {
  type ContextMenuItemDef,
  shouldAllowNativeContextMenu,
} from "../../components/ui/context-menu.js";

export interface UseReaderIframeContextMenuOptions {
  readonly surfaceRef: React.RefObject<HTMLDivElement | null>;
  readonly buildMenuItemsRef: React.MutableRefObject<
    (selectedText: string | null) => ContextMenuItemDef[]
  >;
  readonly activeSelectionTextRef: React.MutableRefObject<string | null>;
  readonly openContextMenuAt: (
    point: { readonly x: number; readonly y: number },
    options: { readonly items: ContextMenuItemDef[]; readonly label: string },
  ) => void;
}

/**
 * Bridges `<foliate-view>` EPUB shadow-DOM iframe `contextmenu` events to the
 * host context menu using incremental `mutation.addedNodes` scanning (no full-tree
 * `querySelectorAll("*")` on every DOM mutation) and keeping the iframe `load`
 * listener decoupled from document-level cleanup so repeated navigations re-bind (RD-09).
 */
export function useReaderIframeContextMenu({
  surfaceRef,
  buildMenuItemsRef,
  activeSelectionTextRef,
  openContextMenuAt,
}: UseReaderIframeContextMenuOptions): void {
  useEffect(() => {
    if (typeof document === "undefined") {
      return;
    }
    const host = surfaceRef.current ?? document.getElementById("lector-book-content");
    if (!host) {
      return;
    }

    const iframeCleanups = new Map<HTMLIFrameElement, () => void>();
    const docCleanups = new Map<HTMLIFrameElement, () => void>();
    const observedRoots = new WeakSet<ParentNode>();
    const observers: MutationObserver[] = [];

    const bindIframeDoc = (iframe: HTMLIFrameElement) => {
      docCleanups.get(iframe)?.();
      docCleanups.delete(iframe);

      let doc: Document | null = null;
      try {
        doc = iframe.contentDocument;
      } catch {
        return;
      }
      if (!doc) {
        return;
      }
      const onContextMenu = (event: MouseEvent) => {
        if (shouldAllowNativeContextMenu(event.target)) {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        let iframeSelected = "";
        try {
          iframeSelected = doc?.getSelection?.()?.toString().trim() ?? "";
        } catch {
          iframeSelected = "";
        }
        const rect = iframe.getBoundingClientRect();
        const selectedText = iframeSelected || activeSelectionTextRef.current;
        const items = buildMenuItemsRef.current(selectedText);
        openContextMenuAt(
          { x: rect.left + event.clientX, y: rect.top + event.clientY },
          { items, label: "Reader" },
        );
      };
      doc.addEventListener("contextmenu", onContextMenu);
      docCleanups.set(iframe, () => {
        try {
          doc?.removeEventListener("contextmenu", onContextMenu);
        } catch {
          // Ignore detached or opaque-origin iframe errors.
        }
      });
    };

    const attachToIframe = (iframe: HTMLIFrameElement) => {
      if (iframeCleanups.has(iframe)) {
        return;
      }
      const onLoad = () => {
        bindIframeDoc(iframe);
      };
      iframe.addEventListener("load", onLoad);
      iframeCleanups.set(iframe, () => {
        iframe.removeEventListener("load", onLoad);
        docCleanups.get(iframe)?.();
        docCleanups.delete(iframe);
      });
      bindIframeDoc(iframe);
    };

    const inspectSubtree = (node: Node) => {
      if (
        !(node instanceof Element || node instanceof DocumentFragment || node instanceof Document)
      ) {
        return;
      }
      if (node instanceof HTMLIFrameElement) {
        attachToIframe(node);
        return;
      }
      const iframes = node.querySelectorAll?.("iframe") ?? [];
      for (let i = 0; i < iframes.length; i += 1) {
        const iframe = iframes[i] as HTMLIFrameElement | undefined;
        if (iframe) {
          attachToIframe(iframe);
        }
      }
      if (node instanceof Element && node.shadowRoot) {
        observeRoot(node.shadowRoot);
      }
      const foliateViews = node.querySelectorAll?.("foliate-view") ?? [];
      for (let i = 0; i < foliateViews.length; i += 1) {
        const shadow = (foliateViews[i] as { shadowRoot?: ShadowRoot | null } | undefined)
          ?.shadowRoot;
        if (shadow) {
          observeRoot(shadow);
        }
      }
    };

    const observeRoot = (root: ParentNode) => {
      if (observedRoots.has(root)) {
        return;
      }
      observedRoots.add(root);

      if (typeof MutationObserver !== "undefined") {
        const observer = new MutationObserver((mutations) => {
          for (const mutation of mutations) {
            for (let i = 0; i < mutation.addedNodes.length; i += 1) {
              const added = mutation.addedNodes[i];
              if (added) {
                inspectSubtree(added);
              }
            }
          }
        });
        observer.observe(root, { childList: true, subtree: true });
        observers.push(observer);
      }

      inspectSubtree(root);
    };

    observeRoot(host);

    return () => {
      for (const observer of observers) {
        observer.disconnect();
      }
      for (const cleanup of iframeCleanups.values()) {
        cleanup();
      }
      iframeCleanups.clear();
      docCleanups.clear();
    };
  }, [activeSelectionTextRef, buildMenuItemsRef, openContextMenuAt, surfaceRef]);
}
