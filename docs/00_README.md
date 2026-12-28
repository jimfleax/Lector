# Lector — Product PRD and Engineering Documentation

**Document set version:** 1.0  
**Prepared:** 27 December 2026  
**Status:** Discovery complete; ready for implementation planning and technical validation  
**Product:** Lector — cross-platform ebook reader and reading ecosystem

## 1. Purpose of this package

This documentation set converts the completed Lector product and technical discovery process into an implementation-oriented specification. It is intended to be read by the product owner, a human engineering team, or an AI coding agent that needs to understand what to build, why the decisions were made, which constraints are mandatory, and what must be validated before release.

The package deliberately distinguishes:

- **Confirmed product decisions (`D-xx`)** — product direction and requirements frozen during product discovery.
- **Confirmed technical decisions (`T-xx`)** — architecture and engineering choices made during technical discovery.
- **Technical recommendations** — implementation detail recommended to realize those decisions; these are not automatically immutable product choices.
- **Open validation items** — facts or library/platform behaviors that must be proven through a prototype, current provider verification, operational test, or legal review.

Do not silently promote a recommendation or assumption into a confirmed decision. If implementation evidence makes a frozen decision impractical or unsafe, document the evidence, propose the smallest necessary change, and obtain approval before changing it.

## 2. Document index

A consolidated single-file version is available as `LECTOR_COMPLETE_SPECIFICATION.md`. The individual files below are the canonical modular specifications.

| File | Purpose |
|---|---|
| `01_PRODUCT_PRD.md` | Product vision, users, scope, features, lifecycle, non-functional needs and product decisions |
| `02_TECHNICAL_PRD.md` | Technical requirements, stack, constraints, quality attributes and implementation principles |
| `03_SYSTEM_ARCHITECTURE.md` | Application topology, monorepo boundaries, components and data flows |
| `04_DATA_ARCHITECTURE.md` | MongoDB entities, document modeling, identifiers, indexes, migrations and deletion |
| `05_API_SPECIFICATION.md` | REST conventions, API module map, contracts, authorization and error handling |
| `06_READER_ARCHITECTURE.md` | Format support, engine evaluation, common reader interface and annotation anchors |
| `07_OFFLINE_SYNC_SPEC.md` | Browser/desktop storage, outbox, synchronization, conflict handling and recovery |
| `08_AI_ARCHITECTURE.md` | AI consent, routing, provider privacy, caching, quotas and failure behavior |
| `09_SECURITY_PRIVACY.md` | Threat model, authentication, content isolation, imports, authorization and privacy |
| `10_INFRASTRUCTURE_OPERATIONS.md` | Hosting, backups, restore drills, monitoring, secrets and deployment operations |
| `11_TESTING_ACCEPTANCE.md` | Test strategy, regression corpus, acceptance criteria and release gates |
| `12_IMPLEMENTATION_ROADMAP.md` | Dependency-aware implementation milestones and sequencing |
| `13_DECISION_LOG.md` | Consolidated D-01–D-73 and T-01–T-55 register, with missing historical details explicitly marked |
| `14_RISKS_OPEN_ITEMS.md` | Risk register, validation backlog and release blockers |
| `15_AI_AGENT_EXECUTION_GUIDE.md` | Instructions for using this package as the source of truth during agent-assisted development |
| `16_TRACEABILITY_MATRIX.md` | Requirement-to-design-to-test traceability |
| `17_SOURCES_AND_REFERENCE_LINKS.md` | Official technical and policy references used in the specification |
| `brand/` | Brand icon suite, asset dimensions, integration prompt and HTML metadata snippet |

## 3. Recommended reading order

1. Read `01_PRODUCT_PRD.md` to understand the product and frozen scope.
2. Read `02_TECHNICAL_PRD.md` and `03_SYSTEM_ARCHITECTURE.md` to understand the architecture.
3. Read the specialist specifications in `04` through `10` before implementing their respective domains.
4. Use `11_TESTING_ACCEPTANCE.md` and `16_TRACEABILITY_MATRIX.md` to determine how each feature is verified.
5. Use `12_IMPLEMENTATION_ROADMAP.md` to sequence work.
6. Use `13_DECISION_LOG.md`, `14_RISKS_OPEN_ITEMS.md` and `15_AI_AGENT_EXECUTION_GUIDE.md` as governance documents throughout implementation.

## 4. Normative language

The words **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT** and **MAY** have their conventional requirements meaning:

- **MUST / MUST NOT:** release-critical requirement unless explicitly marked as a later phase.
- **SHOULD / SHOULD NOT:** expected default; deviations require a written reason and review.
- **MAY:** optional capability or implementation choice.

A requirement marked **Alpha** is expected before public alpha. A requirement marked **Later** is part of the longer product direction but is not necessarily required in the first public alpha. Where the frozen decisions specify a full vertical slice, the first alpha must provide usable end-to-end workflows for the major product areas rather than disconnected mock interfaces.

## 5. Source and freshness policy

Technical documentation for frameworks, identity providers, storage systems, model providers, hosting plans and platform policies changes over time. The links in this package are authoritative references reviewed on 27 December 2026 where practicable, not permanent guarantees. Recheck them immediately before implementation and release, especially:

- Google OAuth client types, consent verification and Drive API scope policy.
- Direct AI provider endpoints (Google AI Studio, Mistral AI, Cloudflare Workers AI) pricing, retention/training disclosures and free quotas (supersedes OpenRouter per [ADR 0014](./adr/0014-ai-gateway-openrouter-policy.md)).
- Vercel Hobby plan eligibility, function/schedule limits and commercial-use terms.
- Cloudflare R2 free-tier limits and billing behavior.
- MongoDB Atlas tier behavior and backup/export compatibility.
- Electron safe-storage behavior on each supported operating system.
- EPUB engine maturity and licensing.

Links are included in the specialist documents. If a source conflicts with this specification, record the conflict in `14_RISKS_OPEN_ITEMS.md` and determine whether the source reveals an implementation detail, a changed external constraint, or a required product decision change.

## 6. Important scope and evidence caveats

1. The product decision register contains two historical IDs, D-12 and D-13, whose exact statements were not preserved in the consolidated discovery record available during document generation. They are intentionally marked as missing historical text. No requirement has been fabricated for them. Recover their exact wording from the original discovery transcript before relying on those IDs.
2. The EPUB engine is standardized on `foliate-js@1.0.1` per [ADR 0009](./adr/0009-epub-engine-readium-web.md) (superseding the initial Readium Web vs `epub.js` provisional candidate).
3. This package specifies broad support targets for several formats. A file extension is not a compatibility guarantee. Each parser/renderer, DRM limitation, conversion path and supported feature must be tested and documented.
4. The zero-additional-monthly-cost objective is a design constraint, not a guarantee that all third-party free tiers will remain free or sufficient. Quota exhaustion must fail safely rather than silently incur charges.
5. The public alpha is India-first, adult-only and non-commercial. The specification preserves the agreed minimal eligibility and availability posture; it does not introduce an elaborate age-verification system or geofencing product feature.
6. This is an engineering/product specification, not legal advice. Privacy notices, India DPDP compliance, Google OAuth verification, copyright/DRM policy and any later commercialization require appropriate review before launch.

## 7. Change control

Every material change must record:

- The affected decision or requirement ID.
- The reason and supporting evidence.
- Whether the change affects product scope, architecture, privacy, security, budget or delivery sequence.
- Migration and backward-compatibility consequences.
- Tests and acceptance criteria that change.
- Approval from the product owner.

Keep the decision log append-only where practical. Do not rewrite history to make a changed decision appear to have been the original choice.
