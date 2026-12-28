# Lector — Product Requirements Document

**Version:** 1.0  
**Date:** 27 December 2026  
**Status:** Product discovery frozen; specification baseline

## 1. Product summary

Lector is a general-purpose ebook reading application and reading ecosystem for people who read fiction, novels, non-fiction, educational material and other digital publications. It combines a high-quality reading experience with library organization, annotations, vocabulary learning, reading statistics, discovery and contextual AI assistance.

Lector is intended to feel like one coherent reading product across web and desktop. It supports multiple file formats through specialized rendering engines, but presents a consistent interaction model: a recognizable library, a comfortable reader, stable reading position, selection actions, annotations, notes, vocabulary and synchronized reading activity. Format-specific controls remain where the underlying file format requires them; a PDF cannot be made to behave exactly like a reflowable EPUB.

The web application is the first launch platform. Desktop follows once the shared reader and domain architecture are stable. The desktop application supports local file imports into Lector-managed storage. The web application supports cloud-backed books and offline downloads in browser storage. Google Drive is the initial user-owned cloud storage provider for ebook binaries. Lector stores account data and reading metadata in its own backend database.

## 2. Product vision

Make reading digital books feel effortless, organized, personal and useful beyond the act of turning pages. Lector should help people build a durable reading library, understand what they read, preserve useful passages, learn vocabulary, reflect on progress and continue reading across devices.

Lector should not be positioned as a school-only application or a children-first product. It is a general-audience reader. The initial public alpha is adult-only and India-first, with a future path to supporting under-18 readers after legally required safeguards are in place.

## 3. Product principles

1. **Reading quality first:** opening and reading a book must be reliable, responsive and comfortable. Supporting many formats must not degrade the core reader.
2. **One coherent product:** different rendering engines must share the same navigation conventions, typography philosophy where applicable, selection actions, annotation model, progress model and visual language.
3. **Offline resilience:** ordinary reading and local user actions must remain available without an active network connection when the required book is available locally.
4. **User ownership:** users control their imported files and Lector-generated data. Lector must not silently scan or take over an entire Google Drive.
5. **Privacy by design:** book content is not sent to AI unless the user explicitly triggers a request and understands what context will be shared.
6. **No hidden inference charges:** AI must not silently switch to paid inference. When free capacity is unavailable, the feature must fail gracefully.
7. **Progress is durable:** reading progress, notes, highlights and vocabulary must not disappear because a tab closes or a network request fails.
8. **Progressive complexity:** build the full product direction through usable vertical slices, not a large collection of unfinished controls.
9. **Low-cost engineering:** prefer open-source libraries and free tiers, but never trade away security, data integrity or user trust merely to preserve a nominally free architecture.

## 4. Target users and use contexts

### 4.1 General readers

People reading novels, essays, non-fiction, reference books and other publications. Their needs include import, library organization, comfortable reading, bookmarks, highlights, notes, search/navigation and progress tracking.

### 4.2 Learning-oriented readers

Readers who collect unfamiliar words, save explanations, translate or simplify difficult passages and revisit useful concepts. The first release focuses on vocabulary capture and essential contextual AI. Advanced flashcards, spaced repetition, quizzes and mastery tracking are later capabilities.

### 4.3 Multi-device readers

Readers who use a browser and one or more desktop devices. They need stable cloud metadata synchronization, local offline access, predictable conflict resolution and an understandable distinction between a book binary and its Lector-generated metadata.

### 4.4 Reader with a local-only library

A desktop user may import files into Lector-managed local storage without uploading them to Google Drive. The local library must work independently of Drive authorization.

## 5. Platforms and launch posture

### 5.1 Web

- First release platform.
- React application built with Vite.
- Cloud account and metadata services through the Hono API.
- Google Drive used for cloud book storage.
- Offline book downloads stored in browser-managed storage.
- Browser compatibility targets will be confirmed through testing.

### 5.2 Desktop

- Electron application using React and Vite.
- Released after the shared reader implementation is stable on web.
- Windows, macOS and Linux are the target operating systems.
- Desktop imports copy files into a dedicated Lector-managed directory.
- Local files remain available without Google Drive.
- Native filesystem operations and secure credential storage are behind desktop adapters.

### 5.3 Public alpha restrictions

- India-first availability.
- Adult-only public alpha, using a simple 18+ attestation rather than a comprehensive age-verification system.
- No elaborate country-detection or geofencing subsystem is part of the product scope.
- The product is general audience, not primarily directed at children.
- Initial alpha is free and non-commercial.
- Reassess hosting and commercial-use terms before any monetization or commercial launch.

These are launch policies and minimal account-entry requirements, not a mandate to build a jurisdiction engine, identity-document verification, parental control system or child-specific interface.

## 6. Core product areas

### 6.1 Library and home

The home experience is personalized and surfaces:

- Continue Reading.
- Recently opened books.
- Reading activity and progress.
- Reading goals.
- Personal library and collections.
- Curated suggestions based initially on user-selected interests.

Navigation uses a hybrid structure: major areas receive dedicated navigation, while context-sensitive actions remain accessible from the current book or selection.

### 6.2 Book import and management

Supported import/storage concepts:

- Desktop: import copies files to a Lector-managed directory.
- Web: use Google Drive and browser downloads for offline use.
- Existing Drive files: users explicitly choose files through Google Picker; Lector must not scan the entire Drive.
- Lector creates a visible `My Drive/Lector/Books/` folder for its own managed cloud files.
- Lector retains original filename and source metadata even when managed internal filenames use opaque IDs.
- The same book may appear in more than one user collection.
- Built-in reading statuses coexist with user-created collections.

A book's binary, the user's metadata about the book, and the file's availability on a particular device are separate concepts. Removing a downloaded copy must not remove annotations or progress.

### 6.3 Reading experience

The reader should follow a familiar Kindle-like workflow without copying proprietary implementation details:

1. Open a book from the library or Continue Reading.
2. Restore the last known reading location.
3. Present a clean reading surface with consistent controls.
4. Allow navigation, typography/layout adjustment where the format supports it, and progress visibility.
5. Selecting text opens a contextual action surface.
6. Common actions include highlight, note, vocabulary save and AI assistance.
7. Deeper explanations and notes appear in an appropriate side panel or detail surface.
8. Save progress and local actions immediately; synchronize when online.
9. Provide a central place to revisit annotations, notes, bookmarks and vocabulary.

Format-specific controls are expected. EPUB supports reflowable typography and reading layout controls. PDF supports page navigation, zoom and page-fit controls. Fixed-layout documents remain fixed-layout where required by the publication.

### 6.4 Annotations and notes

The annotation system includes highlights, notes and bookmarks. It must:

- Preserve selected text where available.
- Store a stable format-specific location anchor.
- Support local offline creation and later synchronization.
- Preserve independent annotations from different devices.
- Detect concurrent edits to the same note and preserve both versions for user resolution.
- Expose annotations in a centralized review surface.

### 6.5 Vocabulary and contextual AI

Initial AI capabilities:

- Define a selected word or phrase.
- Explain selected text.
- Translate selected text into a chosen language.
- Help simplify or clarify text where appropriate.
- Save a word or phrase into the user's vocabulary collection.

Every AI request requires an explicit action. Before the request is sent, the UI must identify the selected text and limited surrounding context that will leave the device. Entire books or chapters are not submitted by default.

The vocabulary builder is a first-release capability. Flashcards, spaced repetition, quizzes, mastery tracking and advanced learning paths remain later-phase capabilities.

### 6.6 Reading activity and statistics

Provide detailed reading metrics and activity history. The initial scope should be based on trustworthy events Lector actually records, not inferred or fabricated reading time. Metrics may include books opened/completed, sessions, reading duration, pages/locations progressed where meaningful, goals and activity trends.

Metrics must distinguish format-dependent measures. A PDF page and an EPUB percentage are not inherently equivalent units.

### 6.7 Discovery, rating and review

Initial discovery relies on user-selected interests, curated suggestions, and a bounded **Open Catalog integration** restricted strictly to public-domain and explicitly open-access, DRM-free sources (`docs/18_OPEN_CATALOG_PRD.md`, `ADR 0018`). Users may browse interest-filtered suggestions (served from seeded/cached metadata with zero live upstream fan-out), search enabled Tier 1 open catalogs (`gutenberg` offline dump/seed, `doab`, `openlibrary_ia` with IA rights verification, `wikisource`), and download/import enabled formats (`epub`, `pdf`, `txt`, `html`) into their own device/Drive storage. Users may assign private star ratings and optional written reviews. No commercial catalogue aggregation, lending/CDL scans, or central Lector ebook binary storage is included.

### 6.8 Collections and statuses

Books have built-in statuses and may belong to multiple custom collections. Collection membership must not be modeled as exclusive. The UI should make it easy to filter the library by status, collection, recency and other available metadata.

### 6.9 Export and account deletion

Users can export Lector-generated information in a ZIP package containing:

- JSON data.
- CSV reading statistics.
- Markdown or HTML notes.
- Relevant metadata.

Original commercial book binaries are not included in the Lector data export by default.

Account deletion must remove Lector-held account data, revoke external authorization, clear relevant caches and offer explicit deletion of Lector-managed Google Drive files. Deleting Drive files requires clear confirmation because this is a destructive action on the user's external storage. The process must distinguish Lector data, Lector-managed Drive objects, imported original desktop files and cached copies.

## 7. Supported format targets

The product direction targets broad support for common unprotected formats. A format being listed here does not mean every feature or every malformed/variant file is guaranteed to work.

| Format | Target handling | Important qualification |
|---|---|---|
| EPUB | Dedicated reflowable/fixed-layout reader engine | Final engine selected after prototype bake-off |
| PDF | PDF.js-backed renderer | Scanned PDFs do not automatically contain selectable text; OCR is separate/deferred |
| TXT | Lightweight text renderer | Encoding detection and large-file handling required |
| HTML | Sanitized HTML renderer | Active content restricted and isolated |
| RTF | Conversion or supported parser | Layout fidelity must be measured |
| DOCX | Conversion into a common reading representation | Conversion may not preserve all Word layout features |
| FB2 | Native parser or conversion | Library maturity and test coverage to be validated |
| MOBI | DRM-free support target | DRM-protected books are out of scope |
| AZW3/KF8 | DRM-free support target | DRM-protected books are out of scope |
| CBZ | Deferred | Do not implement in the initial reader release |

Create and maintain a format capability matrix covering open/render, navigation, selectable text, search, images, metadata, progress, annotations, offline and conversion limitations.

## 8. Product non-goals for initial release

- Circumventing DRM or decrypting protected Kindle books.
- Full external commercial book-catalogue aggregation (restricted strictly to public-domain and open-access, DRM-free sources per `18_OPEN_CATALOG_PRD.md` and `ADR 0018`; no commercial APIs, lending, or CDL).
- A children-specific product mode.
- A dedicated parental dashboard or parental controls.
- Complex age verification or geofencing systems.
- A built-in OCR pipeline as a prerequisite for PDF reading.
- CBZ/comics reader in the initial release.
- Advanced SRS/flashcards/quizzes/mastery workflows in the first AI release.
- Social sharing, public review feeds or public profiles unless separately approved.
- Central Lector object storage for users' entire ebook libraries.

## 9. Product quality requirements

- Reading must remain usable when the network is unavailable, provided the book is available locally.
- Local user actions must be durable before they are represented as saved.
- A book cache must never be confused with the user's canonical book record or annotations.
- Cross-device progress and annotations must synchronize without silently discarding concurrent edits.
- AI content must not be transmitted without explicit action.
- AI must not use paid fallback automatically.
- The reader should maintain consistent design conventions across supported formats.
- Public alpha must provide end-to-end vertical slices across the major product areas.
- No unresolved critical security or data-loss defects may remain at public alpha.
- Backup creation and restoration must be tested before public alpha.

## 10. Product decisions

The authoritative consolidated decision register is `13_DECISION_LOG.md`. Product IDs D-01 through D-73 are frozen. D-12 and D-13 are explicitly marked as missing historical text because their exact statements were not preserved in the source record available for this compilation. Do not infer their content.

## 11. Product success criteria

Public alpha readiness is measured primarily by reliable complete workflows, not by the number of screens:

- A new user can create a Lector account using Google.
- The user can use the library without granting Drive permissions, and can optionally connect Drive during onboarding.
- The user can import/open supported formats through their appropriate paths.
- The reader restores progress and offers format-appropriate controls.
- Highlights, notes, bookmarks and vocabulary can be created, persisted offline and synchronized.
- The user can explicitly request contextual AI and see a clear failure state when free capacity is unavailable.
- User data can be exported and the account can be deleted through the defined lifecycle.
- Reading activity and basic discovery/review flows work end-to-end.
- Backups can be verified and restored within the declared recovery objectives.
- No critical authorization, import, data-loss or privacy defects remain open.
