# Connect two Personal instances

[Italiano](personal-peers-it.md) · Unpublished 1.1.0-rc.9.1 development preview. Use synthetic data only.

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

Use the development CLI 0.3.0 executable from your test kit. Public 0.2.5 lacks these controls. Quit the selected desktop before starting headless. Use `primary` for the other slot or omit the selector to address primary. CLI commands cannot grant access. Provisioning via CLI is limited to the primary Ubuntu route.

```sh
siaas status personal --instance secondary --json
siaas start personal --headless --instance secondary
siaas restart personal --instance secondary
siaas stop personal --instance secondary
```
