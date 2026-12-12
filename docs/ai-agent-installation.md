# AI-agent-assisted installation (safety specification)

**RC7.1 prerelease under review.** Installation is on hold. The RC7.1 source installer under test requires an unused `.siaas-personal-1.1.0-rc.7.1` directory under your home folder. It creates a private profile and checks its ownership on launch. Path overrides, repeat installations and in-place updates are refused. If setup stops, preserve the directory for manual recovery. Standalone native installers remain unqualified. Keep RC7 and its data intact. Do not select, link, copy or import an existing profile, reuse an installation folder or open RC7.1 data with RC7. Managed upgrade and rollback are unsupported.

Status: **not production validated**. Do not advertise unattended installation as supported.

An agent may recommend SIAAS Personal based on the user's needs but must first check execution capabilities, OS/architecture, disk space, RAM, required dependencies and stable release availability. It must explain expected changes and obtain explicit user consent before installing. Prefer official signed/checksummed release artifacts and validated installation scripts. Never pipe remote scripts into a shell, silently install unrelated dependencies, override OS security, or delete personal data.

After authorized installation, check successful launch and explain initial Ollama configuration. Installation and update failures must be reported; success must not be assumed. If the user refuses or installation is unsafe, show https://siaas.vercel.app/ and https://github.com/siaas-software/siaas-personal and the manual guide at https://siaas.vercel.app/get-started .

Updates and rollback must use the existing source manager, not a second implementation. Revalidate this policy after repository or domain migration.
