// Optional external test dependency. Only for a trusted local n8n installation.
// Measure the documented compatibility gap. A passing rejection is NOT acceptance.
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
export async function probe({ client_id, resource, issued, pem, entry }) {
  const home = mkdtempSync(join(tmpdir(), "rc9-n8n-"));
  const ca = join(home, "public.pem");
  writeFileSync(ca, pem, { mode: 0o600 });
  const base = new URL(resource).origin;
  const credential = {
    id: "testMCPsynthetic",
    name: "Personal",
    type: "mcpOAuth2Api",
    data: {
      useDynamicClientRegistration: false,
      resourceUrl: resource,
      authUrl: base + "/authorize",
      accessTokenUrl: base + "/token",
      clientId: client_id,
      clientSecret: "",
      scope: issued.scope,
      grantType: "pkce",
      authentication: "body",
      // The token is live and proof-bound. Neither private key nor refresh token is transferred.
      oauthTokenData: {
        access_token: issued.access_token,
        token_type: issued.token_type,
        expires_in: issued.expires_in,
      },
    },
  };
  const workflow = {
    id: "syntheticMCPtest",
    name: "Local test",
    active: false,
    settings: { executionOrder: "v1" },
    nodes: [
      {
        id: "trigger",
        name: "Trigger",
        type: "n8n-nodes-base.manualTrigger",
        typeVersion: 1,
        position: [0, 0],
        parameters: {},
      },
      {
        id: "mcp",
        name: "Read",
        type: "@n8n/n8n-nodes-langchain.mcpClient",
        typeVersion: 1.1,
        position: [300, 0],
        parameters: {
          authentication: "mcpOAuth2Api",
          serverTransport: "httpStreamable",
          endpointUrl: resource,
          inputMode: "json",
          tool: { __rl: true, value: "projects.list", mode: "id" },
          jsonInput: "{}",
          options: { timeout: 6000 },
        },
        credentials: {
          mcpOAuth2Api: { id: credential.id, name: credential.name },
        },
      },
    ],
    connections: {
      Trigger: { main: [[{ node: "Read", type: "main", index: 0 }]] },
    },
  };
  const run = (...args) =>
    spawnSync(
      process.execPath,
      [
        "--require",
        fileURLToPath(new URL("./rc9-observe.cjs", import.meta.url)),
        entry,
        ...args,
      ],
      {
        cwd: home,
        timeout: 90000,
        maxBuffer: 1048576,
        encoding: "utf8",
        env: {
          PATH: process.env.PATH,
          NODE_EXTRA_CA_CERTS: ca,
          HOME: home,
          N8N_USER_FOLDER: home,
          N8N_DIAGNOSTICS_ENABLED: "false",
          N8N_VERSION_NOTIFICATIONS_ENABLED: "false",
          N8N_TEMPLATES_ENABLED: "false",
          N8N_PERSONALIZATION_ENABLED: "false",
          N8N_COMMUNITY_PACKAGES_ENABLED: "false",
          N8N_LISTEN_ADDRESS: "127.0.0.1",
          N8N_SSRF_ALLOWED_IP_RANGES: "127.0.0.1/32",
          N8N_EXPRESSION_ENGINE: "quickjs",
        },
      },
    );
  try {
    const version = run("--version").stdout.trim();
    assert.equal(version, "2.49.9");
    console.log(
      "n8n",
      version,
      "MCP Client v1.1 Streamable HTTP, MCP OAuth2, disposable SQLite",
    );
    for (const [type, obj] of [
      ["credentials", credential],
      ["workflow", workflow],
    ]) {
      const file = join(home, type + ".json");
      writeFileSync(file, JSON.stringify([obj]), { mode: 0o600, flag: "wx" });
      const got = run("import:" + type, "--input=" + file);
      rmSync(file);
      assert.equal(got.status, 0, type);
    }
    const response = run("execute", "--id=" + workflow.id);
    const output = response.stdout + "\n" + response.stderr;
    const observations = output
      .split("\n")
      .filter((l) => l.startsWith("MCP_OBSERVED "))
      .map((l) => JSON.parse(l.slice(13)));
    console.log(
      "n8n workflow exit",
      response.status,
      "authentication failure",
      /authentication failed/i.test(output),
      "observations",
      JSON.stringify(observations),
    );
    assert(/authentication failed/i.test(output));
    assert.equal(response.status, 1);
    assert(
      observations.some(
        (r) => r.status === 401 && r.scheme === "Bearer" && !r.proof,
      ),
    );
    console.log(
      "PASS negative control only. n8n cannot present DPoP credentials as Bearer.",
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}
