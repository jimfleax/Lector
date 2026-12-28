/**
 * Minimal ambient type facade for foliate-js@1.0.1 (no bundled .d.ts).
 */
declare module "foliate-js/epub.js" {
  export interface FoliateLoader {
    entries?: ReadonlyArray<{ filename: string }>;
    loadText(name: string): Promise<string | null>;
    loadBlob(name: string, type?: string): Promise<Blob | null>;
    getSize?(name: string): number;
  }

  export interface FoliateTocItem {
    label: string;
    href: string;
    subitems?: FoliateTocItem[];
  }

  export interface FoliateSection {
    id: string;
    linear?: string;
    size?: number;
    load(): Promise<string>;
    unload(): void;
    resolveHref?(href: string): string;
  }

  export interface FoliateMetadata {
    title?: string | Record<string, string>;
    author?: string | Array<{ name?: string | Record<string, string> }>;
    language?: string | string[];
  }

  export class EPUB {
    metadata: FoliateMetadata;
    toc: FoliateTocItem[];
    sections: FoliateSection[];
    rendition?: { layout?: string; spread?: string };
    resources?: { allowScript: boolean };
    constructor(loader: FoliateLoader);
    init(): Promise<this>;
    destroy?(): void;
  }
}

declare module "foliate-js/paginator.js" {
  export class Paginator extends HTMLElement {
    setStyles?(styles: string): void;
    open(book: unknown): Promise<void>;
    goTo(target: { index?: number; anchor?: unknown; fraction?: number }): Promise<void>;
    prev?(distance?: number): Promise<void>;
    next?(distance?: number): Promise<void>;
    firstSection?(): Promise<void>;
    lastSection?(): Promise<void>;
    render?(): void;
    getContents?(): ReadonlyArray<{ index?: number; doc?: Document | null }>;
    destroy?(): void;
  }
}

declare module "foliate-js/overlayer.js" {
  export class Overlayer {
    element: SVGElement;
    constructor(doc: Document);
    add(key: string, range: Range, draw: unknown, options?: Record<string, unknown>): void;
    remove(key: string): void;
  }
}

declare module "foliate-js/epubcfi.js" {
  export function parse(cfi: string): unknown;
  export function compare(a: string, b: string): number;
}
