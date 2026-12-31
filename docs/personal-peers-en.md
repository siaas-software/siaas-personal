# Connect two Personal instances

[Italiano](personal-peers-it.md) · Experimental 1.1.0-rc.9.5 reference for synthetic data. Installed peer use, human consent and simultaneous windows are unverified. The grant flow below requires live owner controls. A headless destination cannot approve a new request. Stop if either control is unavailable.

For one instance keep the primary installation. A secondary needs a separate installation and launcher. Check the profile and port in **Settings → MCP Server**. Do not copy or link profiles. A process with your account's privileges can access both.

## Read a project on B from A

1. **B, destination.** Create a test project. In MCP Server choose **Create certificate**, export its public PEM and open **Fingerprint, trust and renewal**. Enable the server and choose **Start**.
2. **A, source.** Open **Connect to another Personal instance** and select the PEM. Compare the instance, address and all 32 fingerprint bytes with B. Stop on mismatch. Confirm and select **Trust this instance**. A can leave its server off.
3. **A.** Export the public request. **B.** Choose **Add client**, import the JSON and compare the callback and DPoP thumbprint with A. This only fills a draft. Alternatively enter those values manually using DPoP. Choose a short registration and only `projects.read` on your test project. Choose **Add permission**, then **Register client**.
4. **B.** Copy the **Public client ID** below the client name. **A.** Paste that ID, check the permissions and choose **Request consent**. **B.** Review the incoming request, project and resources. Refuse unexpected requests. Approve only an exact match within one minute.
5. **A.** In your local project open **Configuration → MCP → Remote Personal operations**. Choose **Discover authorized operations**. With the appropriate local rules, run `projects.list`, then choose `projects.read` and select the returned project. Confirm each operation before sending. If an outcome is unknown, check the destination before repeating a change.
6. Reverse A and B and repeat for independent access in the opposite direction. Never share keys, tokens or profile files.

## Lifecycle

Listener defaults are 8976 and 28976. Identify any process occupying a port. Disable before changing the listener port. In advanced ports use distinct listener and callback ports in the destination's range. Secondary uses 28000–28999. Primary uses 1024–27999 or 29000–65535.

**Stop** releases the listener. Disabling also invalidates grants. If shutdown is incomplete use **Retry stop**. **Refresh and verify** checks a saved grant. **Revoke grant** ends the remote grant. **Remove local trust** removes only local material. Revoke the client on the destination too. After certificate replacement verify trust and register a new client.

Use the verified CLI 0.3.1 executable for your platform. Public 0.2.5 lacks these controls. Quit the selected desktop before starting headless. Use `primary` for the other slot or omit the selector to address primary. CLI commands cannot grant access. Provisioning via CLI is limited to the primary Ubuntu route.

```sh
siaas status personal --instance secondary --json
siaas start personal --headless --instance secondary
siaas restart personal --instance secondary
siaas stop personal --instance secondary
```

## Permanently retire one installation

For fresh RC9.5 installations with the retirement ledger only. Applies to a direct primary or secondary, or an Ubuntu CLI-managed primary. Retirement disables this installation permanently and reserves the slot. Software, profile data, backups, history and receipts stay in place. Verify your backup first. Do not copy a profile between slots.

1. As the installing user identify A and the surviving B. Match each installation UUID against the original receipt and `binding.id` in the account home's `.siaas-personal-1.1.0-rc.9.5/current.json` or `.siaas-personal-1.1.0-rc.9.5-secondary/current.json`. Check pending work and reconcile uncertain results at the destination. Do not replay them. Deny pending prompts. Explicitly approve stopping A, stop its listener and quit A, or use the authenticated CLI stop above with A's explicit slot. Wait for exit. Leave B under its own owner's control.
2. From the matching verified Personal source directory use Node 24.24.0 with no installation or profile environment overrides. Replace SLOT with `primary` or `secondary` and UUID with A's exact ID. Run the first command alone. Check the activation, both IDs, affected registrations, loss of A's grants and trust changes. Only if you approve every effect, replace DIGEST with the displayed `confirmation` and run the second command.

```sh
node scripts/source-manager.mjs retire 1.1.0-rc.9.5 SLOT UUID
node scripts/source-manager.mjs retire 1.1.0-rc.9.5 SLOT UUID --confirm DIGEST
```

3. After `disabled`, A has removed the listed B → A registrations. B's owner must independently revoke each listed A → B client in B's MCP Server settings and remove B's local trust in A if indicated. Keep B available with the original certificate and listener for outgoing proof. The manager never starts B or changes B's settings. Repeat the same confirmed command to finish.
4. Only `retired` is complete. Exit 2 means pending. On interruption inspect with the first command, then resume with the original confirmation. Exit 1 means verification or maintenance failed. Preserve both roots and seek review on mismatch, changed certificate, unavailable proof or uncertain ownership. Never remove locks, restore an activation, uninstall generically or delete directories.
5. Keep B's owner running through completion, including for B → A alone. A confirmed attempt with exit 2 reports `pending`. For `registration`, check the **current** IDs in `revokeInDestinationSettings`, including new IDs for the same key. B's owner must review and explicitly revoke them. For `destination-trust`, open B's connection status and retry the confirmed removal if trust remains. A busy store can leave trust intact. After an interruption, opening status finishes an already authorized cleanup. Retry the original retirement confirmation even if the launcher is gone. Stop on ownership or key mismatch.
