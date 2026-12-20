// Optional stock n8n 2.49.9 from a trusted local installation. No network
// imports, application plugin, custom node or interception of wire traffic.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFile } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { setTimeout as wait } from "node:timers/promises";
export async function workflows({
  entry,
  resource,
  pem,
  redirect_uri,
  project,
  other,
  enroll,
  revoke,
  consent,
  grant,
  refresh,
  modern,
  status,
}) {
  const home = mkdtempSync(join(tmpdir(), "siaas-external-"));
  const ca = join(home, "public.pem");
  const base = new URL(resource).origin;
  const config = (clientId) => ({
    useDynamicClientRegistration: false,
    resourceUrl: resource,
    authUrl: base + "/authorize",
    accessTokenUrl: base + "/token",
    clientId,
    clientSecret: "",
    scope: "projects.read",
    grantType: "pkce",
    authentication: "body",
  });
  const run = (...args) =>
    new Promise((resolve) =>
      execFile(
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
          env: {
            PATH: process.env.PATH,
            HOME: home,
            N8N_USER_FOLDER: home,
            NODE_EXTRA_CA_CERTS: ca,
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
        (err, stdout, stderr) =>
          resolve({
            exit: err ? (err.code ?? -1) : 0,
            output: stdout + "\n" + stderr,
          }),
      ),
    );
  async function load(type, records) {
    const file = join(home, type + ".json");
    writeFileSync(file, JSON.stringify(records), { mode: 0o600, flag: "wx" });
    try {
      const r = await run("import:" + type, "--input=" + file);
      assert.equal(r.exit, 0, type);
    } finally {
      rmSync(file, { force: true });
    }
  }
  try {
    writeFileSync(ca, pem, { mode: 0o600 });
    const version = await run("--version");
    assert.equal(version.exit, 0);
    assert.match(version.output, /2\.49\.9/);
    console.log("n8n 2.49.9 stock MCP Client 1.1 + HTTP Request 4.5");
    // Exercise the real service with isolated credential lookup and state storage.
    // Stop before exchange if the callback cannot be authenticated.
    const n = createRequire(join(dirname(entry), "../package.json"));
    n("reflect-metadata");
    const { OauthService, isAuthorizationResponseIssuerValid } = n(
      "./dist/oauth/oauth.service.js",
    );
    for (const type of ["mcpOAuth2Api", "oAuth2Api"]) {
      const id = await enroll("Callback " + type);
      let stored;
      const ctx = Object.assign(Object.create(OauthService.prototype), {
        getBaseUrl: () => redirect_uri.slice(0, -9),
        getNewConnectionCredentials: async () => ({
          oauthCredentials: config(id),
        }),
        externalHooks: { run: async () => {} },
        logger: { debug: () => {} },
        storeOauthFlowState: async (_, s) => {
          stored = s;
        },
      });
      const url = new URL(
        await ctx.generateAOauth2AuthUri(
          { id: "synthetic", type },
          { userId: "synthetic" },
        ),
      );
      assert.equal(url.origin + url.pathname, base + "/authorize");
      assert.equal(url.searchParams.get("resource"), resource);
      const reply = await consent(url);
      const iss = reply.searchParams.get("iss");
      assert.equal(iss, base);
      assert.equal(stored.issuer, undefined);
      assert.equal(isAuthorizationResponseIssuerValid(stored, iss), false);
      assert.equal(
        isAuthorizationResponseIssuerValid(
          { issuer: base, isIssuerParameterRequired: true },
          iss,
        ),
        true,
      );
      assert.equal(
        isAuthorizationResponseIssuerValid(
          { issuer: base, isIssuerParameterRequired: true },
          base + "/wrong",
        ),
        false,
      );
      console.log(
        "BLOCKED",
        type,
        "manual OAuth service + Personal 302, exact state and iss, stored issuer absent, validator refused, no exchange",
      );
      await revoke(id);
    }
    // Separate registrations and fresh reference PKCE flows. Never reuse the
    // rejected callback or pass a refresh token or proof key into n8n.
    const a = await enroll("MCP read"),
      b = await enroll("HTTP read");
    const cred = (
      id,
      type,
      clientId,
      { access_token, token_type, expires_in },
    ) => ({
      id,
      name: id,
      type,
      data: {
        ...config(clientId),
        oauthTokenData: { access_token, token_type, expires_in },
      },
    });
    const native = "syntheticMcpAuth",
      http = "syntheticWebAuth";
    const creds = (first, second) => [
      cred(native, "mcpOAuth2Api", a, first),
      cred(http, "oAuth2Api", b, second),
    ];
    function workflow(
      id,
      mcp,
      method = "tools/call",
      name = "projects.read",
      args = { project },
    ) {
      const { headers, body } = modern(
        method,
        method === "tools/list" ? null : name,
        args,
      );
      const key = mcp ? native : http;
      const params = mcp
        ? {
            authentication: "mcpOAuth2Api",
            serverTransport: "httpStreamable",
            endpointUrl: resource,
            inputMode: "json",
            tool: { __rl: true, value: name, mode: "id" },
            jsonInput: JSON.stringify(args),
            options: { timeout: 6000 },
          }
        : {
            method: "POST",
            url: resource,
            authentication: "genericCredentialType",
            genericAuthType: "oAuth2Api",
            sendHeaders: true,
            headerParameters: {
              parameters: Object.entries({
                Accept: "application/json, text/event-stream",
                "Content-Type": "application/json",
                ...headers,
              }).map(([name, value]) => ({ name, value })),
            },
            sendBody: true,
            contentType: "json",
            specifyBody: "json",
            jsonBody: JSON.stringify(body),
            options: { timeout: 6000 },
          };
      return {
        id,
        name: id,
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
            id: "read",
            name: "Read",
            type: mcp
              ? "@n8n/n8n-nodes-langchain.mcpClient"
              : "n8n-nodes-base.httpRequest",
            typeVersion: mcp ? 1.1 : 4.5,
            position: [300, 0],
            parameters: params,
            credentials: {
              [mcp ? "mcpOAuth2Api" : "oAuth2Api"]: { id: key, name: key },
            },
          },
        ],
        connections: {
          Trigger: { main: [[{ node: "Read", type: "main", index: 0 }]] },
        },
      };
    }
    const m = workflow("syntheticReadMCP", true),
      h = workflow("syntheticReadWeb", false),
      list = workflow("syntheticListWeb", false, "tools/list"),
      deny = workflow(
        "syntheticDenyWeb",
        false,
        "tools/call",
        "projects.create",
        {},
      ),
      cross = workflow(
        "syntheticCrossWeb",
        false,
        "tools/call",
        "projects.read",
        { project: other },
      );
    await load("workflow", [m, h, list, deny, cross]);
    async function check(w, expected = 200) {
      const { exit, output } = await run("execute", "--id=" + w.id);
      const obs = output
        .split("\n")
        .filter((l) => l.startsWith("MCP_OBSERVED "))
        .map((l) => JSON.parse(l.slice(13)));
      const read =
        output.includes("SyntheticReadOK") && output.includes(project);
      const allowed =
        output.includes("projects.read") &&
        output.includes("projects.list") &&
        !output.includes("projects.create");
      console.log(
        w.id,
        "exit",
        exit,
        "POST",
        obs.map((o) => o.status).join(","),
        "read",
        read,
        "scoped discovery",
        allowed,
        "denied",
        output.includes("denied"),
      );
      assert.ok(!output.includes("SyntheticHidden"));
      assert.ok(
        obs.some(
          (o) =>
            o.status === expected &&
            o.scheme === "Bearer" &&
            !o.proof &&
            o.methodHeader === (w !== m),
        ),
      );
      if (expected !== 200) {
        assert.equal(exit, 1);
        assert.ok(!read);
        return;
      }
      assert.equal(exit, 0);
      if (w === list) assert.ok(allowed);
      else if (w === cross) assert.ok(output.includes("denied") && !read);
      else assert.ok(read);
    }
    const first = await grant(a),
      second = await grant(b),
      expires = Date.now() + 121000;
    await load("credentials", creds(first, second));
    await check(m);
    await check(h);
    await check(list);
    await check(deny, 403);
    await check(cross);
    console.log(
      "PASS pre-enrolled stock workflows. Waiting for real access expiry",
    );
    await wait(Math.max(0, expires - Date.now()));
    await status(401, first);
    await check(m, 401);
    const next = await refresh(a, first),
      web = await refresh(b, second);
    await load("credentials", creds(next, web));
    await check(m);
    await check(h);
    await refresh(a, first, 400);
    await check(m, 401);
    await revoke(b);
    await check(h, 401);
    await revoke(a);
    console.log(
      "PASS reference rotation and replay refusal, workflow expiry, reconnection and revocation. Native OAuth acceptance remains blocked",
    );
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}
