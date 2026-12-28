# SIAAS Personal

## Personal 1.1.0-rc.9.1 · Experimental prerelease

Use a fresh profile and synthetic data. RC9 was internal. Keep RC8 and stable installations separate. Follow the [RC9.1 release notes](docs/releases/1.1.0-rc.9.1.md) and [installation checklist](docs/releases/1.1.0-rc.9.1-readiness.md). Use only authenticated assets for that exact version. Only Ubuntu 22.04 x64 with the Chromium sandbox is supported. Use install-rc.sh for a fresh direct installation or CLI 0.3.0 for a fresh primary. Windows is excluded. Keep Windows on RC8. The generic CLI bootstrap follows Latest.

Use one desktop window at a time. Installed peer consent remains unverified. Read the experimental peer guides in [English](docs/personal-peers-en.md) or [Italian](docs/personal-peers-it.md) before considering any connection.

**Italiano.** Usa profili nuovi e dati di prova. Tieni separate RC8 e stabile. Windows è escluso e resta su RC8. Solo su Ubuntu 22.04 x64 con sandbox Chromium puoi installare l’istanza principale anche tramite CLI 0.3.0. Usa una sola finestra alla volta. Il consenso tra istanze installate resta da verificare.

## Earlier versions

The RC7.2 commands below apply only to that version.

**[RC7.2 is available for isolated testing](https://github.com/siaas-software/siaas-personal/releases/tag/v1.1.0-rc.7.2).** See the [release notes](docs/releases/1.1.0-rc.7.2.md). Use [CLI v0.2.3](https://github.com/siaas-software/siaas-cli/releases/tag/v0.2.3) to verify this release. Stable Latest remains v1.0.0.

## Published RC7.2 baseline

**RC7.2 prerelease · source-only isolated testing.** Install only from the officially published and verified RC7.2 prerelease after integrated L3 acceptance is recorded. The admitted scope is fresh managed installation from the official source ZIP on Windows x64 (PowerShell) and Ubuntu 22.04 x64 glibc (Bash), with a working Chromium sandbox. The compatible CLI is limited to fresh Personal installation on the same Ubuntu environment. Ubuntu 24.04 and other Linux distributions are outside this RC desktop scope. macOS, Arm64 and standalone packages are excluded.

The installer needs the path `.siaas-personal-1.1.0-rc.7.2` in your home folder to be absent. It creates a separate profile and verifies ownership at launch. Keep RC7.1 and earlier profiles separate. Never reuse, copy, link or import another profile. Path overrides, reinstall, migration, in-place update and shared-profile rollback are unsupported. Never open RC7.2 data with RC7.

After a temporary file lock, close programs using the folder. Only the same verified direct RC7.2 installer may resume its own attempt. Stop on integrity, permission or policy errors. Never retry a partial CLI installation or uninstall by channel. Preserve folders and logs privately for manual review.

### Security and unsigned distribution

Use only a fresh, isolated test account without sensitive data or proxy credentials. Keep diagnostics private. If your environment needs an authenticated proxy, defer installation. Never paste raw logs into public reports.

The desktop uses Electron 44.12.2 with embedded Node 24.23.0. Coverage of the [16 Node 24 security fixes released in December 2026](https://nodejs.org/en/blog/release/v24.24.0) is unverified in Electron. The separate managed Node 24.24.0 service does not correct the embedded runtime. No trigger was identified for 15 cases on the reviewed application paths. Inherited proxy configuration can still expose credentials in error messages (CVE-2026-144275). The test restriction limits exposure. Stable requires verified remediation.

SIAAS scripts and locally assembled applications are unsigned by the publisher. Verify the release source, SHA-256 inventory and official runtime hashes. Checksums do not authenticate the publisher. Windows may display SmartScreen warnings or block execution. Stop if your security policy prevents use. Do not disable protections. Preserve LICENSE, THIRD_PARTY_NOTICES.md and supplier notices. Optional downloads remain subject to their own terms.

<img src="src/app/icon.svg" alt="SIAAS hand and green stars" width="88">

**Your projects, your knowledge, your local AI assistants.**

SIAAS Personal is a free, open-source, privacy-first desktop AI assistant platform.
It brings local AI models, documents and conversations into one workspace on your
computer. Use it to study, prepare reports, explore spreadsheets or organize the
information you need for everyday work.

[Get started](https://siaas.vercel.app/get-started) ·
[English documentation](https://siaas.vercel.app/documentation/en/introduction) ·
[Documentazione italiana](https://siaas.vercel.app/documentation/it/introduction) ·
[Latest stable release](https://github.com/siaas-software/siaas-personal/releases/latest)

## Why SIAAS?

- **Keep your workspace local.** Your documents, conversations and retrieval data
  are stored on your computer. Local models run through Ollama.
- **Build around your tasks.** Give each assistant a purpose, instructions, its
  own model and the sources it needs.
- **Start without an account.** Normal use requires no SIAAS account, paid AI API
  or Docker installation.
- **Stay in control.** Choose models that fit your computer, inspect supporting
  sources and customize reusable templates. The code is available under MIT.

## Main features

This branch tracks RC7.1 development. See the [official releases](https://github.com/siaas-software/siaas-personal/releases) for published functionality.

| Feature | What you can do |
| --- | --- |
| Projects and Assistants | Organize a course, activity or project into assistants with distinct roles, instructions and conversations. |
| Knowledge and local retrieval | Import PDF, DOCX, TXT or Markdown, connect a folder, and ask questions supported by relevant passages. Scanned PDFs need OCR first. |
| Chat and AI assistance | Draft, explain, summarize and explore ideas with a local model. Compatible tool-capable models can also search sources and prepare reports. |
| Structured Data Analysis | Import CSV/XLSX and ask for totals, comparisons or grouped results. Clear files are prepared automatically; ambiguous values and cross-file relationships need your confirmation. Calculations run through a bounded local engine with source evidence. |
| Actions and Data Cell | Reuse instructions for reports, mind maps, flashcards and quizzes, or create custom Actions. Data Cell / Data table is a separate chat tool for requesting a table; it does not replace verified spreadsheet calculations. |
| Templates | Start with prepared assistants, then personalize the project and select suitable models. |
| Models and Overview | Choose and download local models, see which are loaded, and inspect available computer resource readings. |

Configured public websites can be consulted on demand within each assistant’s saved scope, page budget and consent.

AI answers can be wrong. Review cited sources, data assumptions and important
conclusions; local execution does not guarantee answer quality.

## How it works

**Project → Assistants → Optional Knowledge → Chat**

1. Create a project for an activity, or start from a template.
2. Give each assistant a role and instructions.
3. Open **Models**, select a suitable local model and allow any download to finish.
4. Optionally add files, a folder or public web sources in **Knowledge**.
5. Ask a question in **Chat** and inspect the evidence used in the answer.

SIAAS checks for a compatible Ollama service and reuses it where possible. If
Ollama is missing, it can offer a managed installation. Document retrieval uses
a separate local embedding model; adding Knowledge does not retrain your chat
model. Once the required software and models are ready, local chat and document
retrieval can work offline.

## Getting started

Use the [installation guide](https://siaas.vercel.app/documentation/en/installation)
and [first conversation walkthrough](https://siaas.vercel.app/documentation/en/quickstart).
Start with one assistant and a small set of documents. Knowledge is optional.

### Installation of the published stable release

The supported public distribution is a **source installer**: it downloads verified
release files, provisions an application-managed Node.js runtime, builds the app
and creates a launcher. There is no separate published EXE or DMG installer.
You do not need a global Node.js, npm or Git installation for this route.

Review the official script before running it. Use a normal terminal and follow
your operating system's security controls.

**Windows — PowerShell:**

```powershell
irm https://siaas.vercel.app/install.ps1 | iex
```

**macOS or Linux — Terminal:**

```bash
curl -fsSL https://siaas.vercel.app/install.sh -o install-siaas.sh
bash install-siaas.sh
```

Open **SIAAS Personal** from the Windows Start menu or Linux application menu.
On macOS, open `~/Applications/SIAAS Personal.command`.

These commands select the **stable channel**. To test a release candidate, use
the explicit RC installer and instructions attached to that
[prerelease](https://github.com/siaas-software/siaas-personal/releases).
Candidates use a separate installation and data profile. A development build can
contain changes that have not yet been released.

### Updates and existing workspaces

Use **Settings → Application updates** for stable updates. Back up the complete
data directory with the app closed, and back up linked originals separately.
Rollback restores an application version, not an earlier database. The supplied
uninstall scripts remove launcher registration while preserving versions and data.
See [installation and recovery](docs/installation-en.md) and the
[migration guide](docs/migration-en.md) for existing installations.

## Templates

The [official catalog](https://github.com/siaas-software/siaas-templates) provides
these six starting points, adopted by the current development branch:

| Template | Useful for | Palette |
| --- | --- | --- |
| Computer Science Study | Learning programming, algorithms and TypeScript with focused tutors. | Sky |
| Production Planning | Comparing orders, inventory, bills of materials and material requirements. | Slate |
| Personal Finance | Reviewing transactions, budgets and savings while keeping currencies separate. | Mint |
| Construction Cost Analysis | Comparing construction estimates, bills of quantities and cost variances. | Peach |
| Technical Documentation | Finding evidence in technical documents and drafting reports or site minutes for review. | Lavender |
| Materials & Procurement | Comparing material lists, supplier quotations and procurement gaps. | Aqua |

Open **Templates**, choose **Use template**, then select the models for its
assistants and add your own sources. You can also import an official downloadable
template file or save and share your own project configuration. No JSON editing
is needed.

Templates include instructions and any configured public website addresses; they
do not include your documents, conversations or installed models. Review text and
URLs before sharing. Existing projects and customized templates are preserved
when the bundled catalog changes. Older releases may contain fewer templates
and may use fallback colors when importing newer definitions.

These presets help organize and analyze your inputs. They do not supply missing
data, optimize production schedules automatically, or replace professional review
of financial or construction decisions.

## Privacy and local AI

Local inference, embeddings and workspace storage run on your computer. No paid
cloud inference provider is required. Protect your operating-system account and
backups: local storage is not a promise of encrypted storage.

Network access still occurs when you install or update software, download models,
import or refresh a web source, or consult configured websites. Some study
templates include public URLs that are fetched when their sources are prepared.
Configured website consultation reads only approved URLs and allowed direct links;
it does not send the question or local document contents to the website.

For the distinction between saved web sources and configured websites,
read [sources and research](docs/research-en.md). For backups, see
[local data](https://siaas.vercel.app/documentation/en/data).

## Supported platforms

The stable source channel targets **Windows, macOS and Linux**, on **x64 and arm64**.
Platform support is a distribution target, not a claim that every native
OS/architecture combination has passed acceptance testing; consult the selected
release's notes and testing limitations.

- Start with about **8 GB RAM and 10 GB free disk space** for small models; larger
  models and optional modules require more. A dedicated GPU is optional.
- Windows needs PowerShell 5.1 or later and archive tools.
- macOS/Linux need Bash, curl, tar, unzip and sha256sum or shasum. Linux also needs
  a graphical desktop and Electron's system libraries. Native builds may need
  compiler tools.
- Internet is needed for installation and initial model downloads.

## Documentation

- **User guides:** [English](https://siaas.vercel.app/documentation/en/introduction)
  and [Italiano](https://siaas.vercel.app/documentation/it/introduction).
- **Installation and troubleshooting:** [public guide](https://siaas.vercel.app/documentation/en/installation)
  and [troubleshooting](https://siaas.vercel.app/documentation/en/troubleshooting).
- **Feature details:** [Structured Data Analysis](docs/structured-data-analysis.md),
  [Actions](docs/actions-en.md), and [optional research](docs/research-en.md).
- **Release availability:** [stable release](https://github.com/siaas-software/siaas-personal/releases/latest)
  and [all releases and candidates](https://github.com/siaas-software/siaas-personal/releases).

## Open source and contributing

Bug reports, documentation improvements and code contributions are welcome.
Include your OS, application version, reproduction steps and a sanitized error
message when [reporting a problem](https://github.com/siaas-software/siaas-personal/issues).
See [CONTRIBUTING.md](CONTRIBUTING.md) for GitFlow and pull request requirements.

### Development

Use Git, a graphical desktop and the Node.js version pinned in [runtime.json](runtime.json) with its bundled npm.

```bash
git clone --branch develop https://github.com/siaas-software/siaas-personal.git
cd siaas-personal
npm run desktop:install
npm run desktop
```

`desktop:dev` builds and launches Electron; run it again after source changes.
Use a clean project directory without glob metacharacters. Run the repository
npm scripts for development, builds and serving. They check the locked native
compiler and disable both Next.js downloaders before Next starts. A missing or
changed compiler stops the command. Restore the locked optional dependencies
in a fresh tree. Direct framework invocations and alternate roots are outside
this build procedure.

The desktop installer verifies the locked archives before extraction. It skips
the optional Next.js image optimizer and its private dependencies. The checked-in
icons are copied unchanged. Run `npm run icons:check` to verify their provenance.
A generic `npm ci` can install optional packages outside the managed selection.

RC7.1 managed source installation requires an enforced resource limit before npm
can unpack dependencies. Linux x64 uses /usr/bin/prlimit. Windows x64 requires the
64-bit system Windows PowerShell, permission to run the local supervisor
and compile its C# helper, and support for Job Object assignment at creation.
Windows builds and directory packaging use the same job supervisor.
If the host refuses these controls, stop and retain the error. Keep local
execution policy, signatures and endpoint protections in place.

The web-only `npm run dev` entry point does not provide the desktop workspace.
For application changes run `npm test`, `npm run typecheck`, `npm run build` and
`npm run desktop:build`, plus relevant regressions. For documentation changes,
check Markdown, links and factual consistency. Maintainer details, including
template synchronization, are in [the developer reference](docs/developer-reference.md).

## License

Original SIAAS Personal code is licensed under the [MIT License](LICENSE).
Copyright © 2026 Davide Abbatiello. Third-party components, model weights and
referenced websites retain their own terms; see [third-party notices](THIRD_PARTY_NOTICES.md)
and [open-source licenses](docs/open-source-licenses.md).
