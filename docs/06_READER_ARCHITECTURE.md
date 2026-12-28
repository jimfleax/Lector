# Lector — Reader Architecture and Format Compatibility

**Version:** 1.0  
**Date:** 27 December 2026

## 1. Reader experience objective

Lector supports multiple publication formats but must feel like one reading product. A user should recognize the same reading workflow and interaction language when moving between books, even though the document engines and format-specific controls differ.

The reader follows a Kindle-inspired lifecycle:

1. Open a book from Library or Continue Reading.
2. Restore the most recent valid location.
3. Render the publication in a calm, configurable reading surface.
4. Provide navigation and format-appropriate layout controls.
5. Allow text selection and common annotation actions.
6. Provide a consistent annotation/notes/vocabulary review surface.
7. Persist user actions locally and synchronize them when available.

Do not imitate proprietary UI assets or implementation. Reuse familiar user expectations, not protected branding or code.

## 2. Shared reader architecture

All format engines implement a common Lector-facing interface. The interface describes capabilities and lifecycle events without pretending that every format has the same rendering model.

Illustrative TypeScript contract:

```ts
interface ReaderEngine {
  readonly format: SupportedFormat;
  readonly capabilities: ReaderCapabilities;
  open(input: ReaderOpenInput): Promise<ReaderDocumentInfo>;
  close(): Promise<void>;
  goTo(location: ReaderLocation): Promise<void>;
  getCurrentLocation(): Promise<ReaderLocation | null>;
  getProgress(): Promise<NormalizedProgress | null>;
  search?(query: string): Promise<SearchResult[]>;
  getSelection?(): Promise<ReaderSelection | null>;
  applyPresentation(settings: ReaderPresentationSettings): Promise<void>;
  subscribe(listener: ReaderEventListener): () => void;
}
```

The interface is illustrative; the final version should avoid optional-method proliferation by using capability-specific interfaces or typed adapters. Define capabilities such as selectable text, reflow, pagination, zoom, search, internal navigation, media, fixed layout and annotation anchoring.

### 2.1 Common UI shell

Shared reader shell owns:

- Header/back navigation and book identity.
- Reading progress display where meaningful.
- Table of contents/navigation entry point.
- Common selection toolbar.
- Annotation/notes/vocabulary panels.
- Theme and general visual tokens.
- Sync state indicators.
- Reader settings panel shell.

Format adapter owns:

- Document rendering surface.
- Format-native navigation.
- Valid location encoding/decoding.
- Selection and text extraction.
- Format-specific presentation controls.

### 2.2 Consistency rules

- Keep selection toolbar actions and their order consistent where actions are supported.
- Keep highlights, notes and bookmarks visually recognizable across formats.
- Use shared spacing, colors, typography hierarchy, overlays and panel conventions.
- Keep progress and sync status in equivalent locations.
- Do not force identical pagination controls onto a format that does not paginate.
- Do not force a PDF to reflow or change fixed page geometry merely to resemble EPUB.

## 3. EPUB engine decision

[T-14](./13_DECISION_LOG.md#3-technical-decisions-t-01-to-t-55) is **Accepted** as `foliate-js@1.0.1` per [ADR 0009](./adr/0009-epub-engine-readium-web.md), superseding the initial Readium Web vs `epub.js` prototype note below (retained as historical context).

### 3.1 Readium Web

Readium Web is a standards-oriented toolkit for web reading. Its current project description indicates EPUB support and says the project is a work in progress, with separate TypeScript and Go toolkits. The Go toolkit supports publication resource processing/serving and manifest/position-related responses; the TypeScript toolkit is aimed at the web reader. This may imply infrastructure that Lector does not need for a local-first downloadable EPUB, so prototype the TypeScript path independently.

Source: [Readium Web repository and status](https://github.com/readium/web).

### 3.2 epub.js

epub.js is a JavaScript library for rendering EPUB documents in browsers, with pagination and rendering functionality. Its repository identifies the v0.3 line. Its maturity and maintenance cadence, EPUB3 compatibility, browser/Electron behavior, annotation hooks and accessibility must be evaluated against Lector's needs.

Source: [epub.js repository](https://github.com/futurepress/epub.js/).

### 3.3 Required bake-off

Create a throwaway prototype using both engines and the same legal fixture corpus. Compare:

- EPUB2/EPUB3 behavior and fixed-layout support.
- Navigation and table of contents.
- CFI or equivalent stable location support.
- Text selection and range extraction.
- Highlight/annotation persistence and restoration.
- Font, margin, line-height and theme controls.
- Pagination and continuous scrolling.
- Local blob/file input and large-file performance.
- Web/Electron parity.
- Accessibility and keyboard navigation.
- Error handling on malformed archives.
- Licensing, dependency health and long-term maintenance.
- Build size and integration complexity.

Decision criterion (historical): choose the engine that meets Lector's test corpus and integration requirements with the smallest long-term maintenance burden. **Outcome:** `foliate-js@1.0.1` is accepted per [ADR 0009](./adr/0009-epub-engine-readium-web.md).

## 4. PDF engine

Use Mozilla PDF.js as the PDF parsing/rendering foundation and build a Lector-specific interface using its display layer. PDF.js distinguishes a core parser, display API and viewer layer; its documentation describes the display layer as the API used for rendering and document information, while the viewer can serve as a starting point rather than an unmodified embed.

Source: [PDF.js getting started](https://mozilla.github.io/pdf.js/getting_started/).

PDF-specific controls:

- Page navigation and page count.
- Zoom in/out and fit-width/fit-page options.
- Page thumbnails/outline where supported.
- Text selection where the PDF contains usable text layers.
- Page-position bookmarks and annotation overlays.
- Search when text extraction supports it.

Scanned PDF pages are images. Text selection, vocabulary and contextual AI cannot work reliably until OCR exists. OCR is not a first-release assumption. The UI should explain when selectable text is unavailable rather than pretending extraction succeeded.

## 5. Other format handling and support tiers

Alpha-supported formats are **TXT, PDF, EPUB, and HTML**. Legacy converted formats (**DOCX, RTF, FB2, MOBI, AZW3/KF8**) are **Post-Alpha**, and **CBZ** is **Deferred**.

| Format | Support tier | Initial strategy | Key validation |
|---|---|---|---|
| EPUB | Alpha | `foliate-js@1.0.1` ([ADR 0009](./adr/0009-epub-engine-readium-web.md)) | EPUB2/3, TOC, anchors, layout, untrusted archive isolation |
| PDF | Alpha | Mozilla PDF.js display layer | Text layer, zoom, page-space anchors, large/scanned PDF limits |
| TXT | Alpha | Lightweight reader; detect encoding, normalize line endings, handle large files incrementally | Encoding correctness, offsets, large document memory |
| HTML | Alpha | Sanitize and render in isolated context | Script removal, resource restrictions, CSS limits, link handling |
| DOCX | Post-Alpha | Convert to normalized reading representation | Headings, paragraphs, lists, tables, images, footnotes and text mapping |
| RTF | Post-Alpha | Convert or use maintained parser | Formatting, character encoding and extraction fidelity |
| FB2 | Post-Alpha | Native parse or conversion | Metadata, sections, images, styles and nested structures |
| MOBI | Post-Alpha | DRM-free parser/conversion | Variants, encoding, images and table of contents |
| AZW3/KF8 | Post-Alpha | DRM-free parser/conversion | KF8 support, layout, metadata and unsupported feature reporting |
| CBZ | Deferred | Deferred | No initial implementation |

A conversion pipeline should produce a common structured reading representation, not flatten every document to PDF or plain text. Suggested representation blocks include heading, paragraph, list, quote, table, image, page break, footnote/reference and source-format location metadata.

Do not choose a converter solely because it handles one sample file. Validate legal distribution, maintenance, security posture, file limits and location mapping. Avoid server-side conversion that requires a paid compute service unless separately approved.

## 6. Annotation location model

A common annotation record wraps format-native anchors. It must not erase the differences between formats.

Examples:

- EPUB: CFI range or engine-native structural locator, plus text quote fallback.
- PDF: page index and normalized page-space rectangles, plus selected text when extractable.
- TXT: character offsets tied to a document fingerprint/version, plus quote/context fallback.
- HTML: stable element/text selector or normalized block ID plus quote fallback.
- Converted DOCX/RTF/FB2/MOBI/AZW3: normalized block ID and offsets plus original source location when available.

### 6.1 Anchor reattachment

When a book file changes or an engine version changes:

1. Attempt to resolve the original native anchor.
2. Verify that the selected text/context still matches.
3. If it fails, attempt quote-based re-anchoring using prefix/suffix context and document fingerprint.
4. If confidence is low, mark the annotation unresolved and ask the user to repair it; do not silently attach it to unrelated text.

### 6.2 PDF coordinate handling

Store coordinates in normalized page space (0–1 relative to the page bounds) where feasible, not raw viewport pixels. Account for page rotation and crop boxes. Rendering zoom must not change annotation position.

## 7. Selection action workflow

Selection produces a common `ReaderSelection` object with:

- Extracted text.
- Format-native location.
- Limited surrounding context.
- Text direction/language hints where available.
- Selection capability/status.

The common toolbar can expose:

- Highlight.
- Add note.
- Save vocabulary.
- AI definition/explanation/translation, depending on selection and availability.
- Copy, where appropriate and permitted.

Selection text sent to AI must pass through the explicit per-action consent step in `08_AI_ARCHITECTURE.md`.

## 8. EPUB layout preference

Store preferred EPUB layout per book, with a global default used when no book-specific setting exists. Support pagination or continuous scrolling where the publication and engine support it. Respect fixed-layout publication metadata; do not override the content's intended fixed layout with reflow controls.

## 9. Reader regression corpus

The corpus must cover valid, edge-case and adversarial examples. Each fixture has metadata describing expected capabilities and known limitations. CI should test opening, basic navigation, progress round-trip, selection where supported and annotation anchor round-trip. Visual baselines should allow platform-specific rendering tolerances.

Only use public-domain, synthetic or explicitly licensed files. Keep fixture provenance and license in the repository.

## 10. Reader acceptance criteria

- Book opening produces a usable reading surface for every format marked Alpha-supported.
- The reader restores the last valid location after restart and sync.
- Format-specific controls are correct and do not leak into unrelated formats.
- Common toolbar and annotation management follow shared interaction conventions.
- An annotation anchor round-trips through save, close, reopen and synchronization.
- A failed anchor resolution is visible and recoverable.
- Malformed or hostile files fail safely without escaping the reader's security boundary.
- Large book workloads meet benchmark targets once established.
- Unsupported DRM-protected content is rejected with a clear message.
