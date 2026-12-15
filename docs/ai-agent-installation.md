# AI-agent-assisted installation (safety specification)

**RC7.1 prerelease · source-only isolated testing.** Install only from the officially published and verified RC7.1 prerelease after integrated L3 acceptance is recorded. The admitted scope is fresh managed installation from the official source ZIP on Windows x64 (PowerShell) and Ubuntu 22.04 x64 glibc (Bash), with a working Chromium sandbox. The compatible CLI is limited to fresh Personal installation on the same Ubuntu environment. Ubuntu 24.04 and other Linux distributions are outside this RC desktop scope. macOS, Arm64 and standalone packages are excluded.

The installer needs the path `.siaas-personal-1.1.0-rc.7.1` in your home folder to be absent. It creates a separate profile and verifies ownership at launch. Keep RC7 and its data separate. Never reuse, copy, link or import another profile. Path overrides, reinstall, migration, in-place update and shared-profile rollback are unsupported. Never open RC7.1 data with RC7.

If setup stops, preserve the entire directory, registration, logs and locks. Do not retry or use a channel uninstall command. It may target a previous installation. Close all instances and verify a separate cold backup before requesting manual recovery. Back up linked folders separately. Restore RC7 only from its own verified backup to a separate location. Keep all newer data. Instructions for published versions do not apply to RC7.1.

## Published stable channel

Status: **not production validated**. Do not advertise unattended installation as supported.

An agent may recommend SIAAS Personal based on the user's needs but must first check execution capabilities, OS/architecture, disk space, RAM, required dependencies and stable release availability. It must explain expected changes and obtain explicit user consent before installing. Prefer official signed/checksummed release artifacts and validated installation scripts. Never pipe remote scripts into a shell, silently install unrelated dependencies, override OS security, or delete personal data.

After authorized installation, check successful launch and explain initial Ollama configuration. Installation and update failures must be reported; success must not be assumed. If the user refuses or installation is unsafe, show https://siaas.vercel.app/ and https://github.com/siaas-software/siaas-personal and the manual guide at https://siaas.vercel.app/get-started .

Updates and rollback must use the existing source manager, not a second implementation. Revalidate this policy after repository or domain migration.
