# RC7.1 implementation and acceptance record

## Verified starting point (2026-12-10)

Official prerelease v1.1.0-rc.7, GitHub release 476613645, immutable, source commit 2fd1bfcc341e5882b0986f558ccc76b61a3b9221. All 12 public downloads matched the asset lengths and GitHub SHA-256 digests. The 11 payloads matched SHA256SUMS.txt. The ZIP comment matched the release commit. ZIP SHA-256: 03f20c7bd272db4363f5df527b4f7be770da3f80101b26ea38152151b63b7d43.

Feature base develop cf58e7e615873eb1d7f3faa38c6952b885b844d2 differs from the tag in three release documents. Use the published readiness, Windows and release notes for qualification. Stable main 786250a13f1ac5b9d6aa7156c2507e094318e5bc. Active rulesets 25665792 and 25666094 require PRs and resolved threads for main/develop, prohibit forced updates and deletion, and protect existing v* tags from updates. Both bypass lists are empty. Classic protection API returned 403.

Open PRs at baseline: #20, #21, #23, #24, #26, #33 (test and installer work), #46 (RC8 scoped recall/recovery), #47 (RC9 inbound HTTP MCP), #49 (RC10 data and index providers). #50 tracks the post-stable project builder. Keep these out of the RC7.1 diff. Preserve the existing RC7 trace, MCP client and portable presets.

## Disposition register

| RC7 surface | RC7.1 disposition | Evidence and compatibility |
| --- | --- | --- |
| Native chat/router, knowledge, ordinary configured websites, structured files, projects and assistants, orchestration, Actions, Templates, Skills, approvals, trace, MCP client, Ollama | Supported | Preserve routes, scope, cancellation and ownership. Exercise without a model where supported. |
| Advanced Reasoning (Laya), Advanced Web Research (Morphic and SearXNG) | Remove | Separate Beta switches, assistant opt-in, local service lifecycle, Docker configs, Python and nested npm installation. Remove calls and service files. Leave saved URLs, consent, old workspace keys, conversations and external containers/files intact. |
| SDXS images and deterministic FFmpeg, including photo-to-video | Retain only on RC7-qualified profiles | Preserve admission, explicit approval, limits, cancellation and artifacts. Backend and model rights require separate artifact-specific review before any redistribution. |
| Wan2.1 text-to-video | Engineering only | Published final NO-GO. Exclude worker, fixtures and build/download recipes from delivered archives. Keep historic evidence and previously generated artifacts. |
| Installer adapter experiments and next-release plans | Engineering only | Existing separate PRs. No adoption by this release. |
| Design system | Authoritative GitHub specification | Maintainer confirmed v0.2 at 1e3a78385e8e81e716b9967da10fb5ba2ce809dd. The adoption decision at e613d050513059e22ed7c6c99ca8d3d80d7f5897 in siaas-design-system PR #2 governs implementation and future changes. |

## Ordered changes and acceptance

1. Inventory package locks, service runtimes, optional downloads, attribution, packaging and cross-repository references.
2. Remove Beta entry points, backends and controls. Regression-test pre-existing data, consent, standard source routing and rejected removed operations.
3. Inspect source ZIP and desktop staging. Record before/after license inventory; retain all applicable notices and escalate outstanding artifact provenance.
4. Map approved tokens and shared components onto retained screens. Keep presentation separate from domain state. Validate panel defaults, keyboard focus, metadata-only Inspector and structured configuration.
5. Exercise the supported screens in Electron at desktop and narrow widths, including busy, failed and approval states. Capture real screenshots and accessibility findings.
6. Align EN/IT app, site preview, guides, third-party notices and roadmap in owning repositories. Coordinate review before public publication.
7. Record exact-commit L1, integration, Electron, upgrade and platform results, security, distribution and checksums. Independent review precedes candidate handoff. Release authorization is separate.

Status: implementation in progress. No RC7.1 acceptance or release authorization. No stable promotion. Windows packaged acceptance, English Narrator and native arm64 coverage must retain the status recorded by the RC7 release until fresh evidence exists.
