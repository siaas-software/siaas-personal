import { options } from "./settings";
import { provision, publicIdentity, serverIdentity } from "./certificate";
import { randomUUID } from "node:crypto";
import { statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { z } from "zod";
import { privateStore } from "../profile-owner";
import { requireDesktop } from "../application";
import { captureSelection } from "../application-resources";
import {
  appId,
  owned,
  type Picked,
  type ApplicationGrant,
} from "../application-policy";
import type { LocalDatabase } from "../database";
import { digest, fingerprint, token, proof } from "./proof";

export const scopes = [
  "projects.read",
  "projects.create",
  "projects.update",
  "projects.import",
  "assistants.read",
  "assistants.create",
  "assistants.update",
  "assistants.execute",
  "actions.read",
  "actions.assign",
  "actions.execute",
  "skills.read",
  "skills.assign",
  "mcp.assign",
  "knowledge.read",
  "knowledge.url",
  "knowledge.link",
  "knowledge.use",
] as const;
const op = z.enum(scopes);
const targets = {
  "projects.create": "",
  "projects.read": "p",
  "projects.update": "p",
  "projects.import": "p",
  "assistants.create": "p",
  "assistants.read": "pa",
  "assistants.update": "pa",
  "assistants.execute": "pa",
  "actions.read": "pr",
  "actions.assign": "pr",
  "actions.execute": "par",
  "skills.read": "pr",
  "skills.assign": "par",
  "mcp.assign": "par",
  "knowledge.read": "par",
  "knowledge.link": "par",
  "knowledge.use": "par",
  "knowledge.url": "pa",
} satisfies Record<(typeof scopes)[number], string>;
const right = z
  .strictObject({
    operation: op,
    decision: z.enum(["allow", "ask", "deny"]),
    project: appId.optional(),
    assistant: appId.optional(),
    resource: z.string().min(1).max(128).optional(),
    digest: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .refine((r) => {
    const shape = targets[r.operation];
    if (
      Boolean(r.project) !== shape.includes("p") ||
      Boolean(r.assistant) !== shape.includes("a") ||
      Boolean(r.resource) !== shape.includes("r")
    )
      return false;
    if (
      Boolean(r.digest) !==
      ["skills.assign", "mcp.assign"].includes(r.operation)
    )
      return false;
    if (!r.resource) return true;
    if (r.operation === "mcp.assign")
      return /^mcp\.[0-9a-f]{64}$/.test(r.resource);
    if (r.operation === "actions.execute")
      return r.resource === "builtin:list-sources";
    if (
      r.operation.startsWith("actions.") &&
      /^builtin:[a-z0-9_-]{1,90}$/.test(r.resource)
    )
      return true;
    return (
      r.operation !== "actions.assign" && appId.safeParse(r.resource).success
    );
  });
const redirect = z
  .string()
  .max(512)
  .regex(/^http:\/\/127\.0\.0\.1:[1-9]\d{3,4}\/[A-Za-z0-9_/-]+$/)
  .refine((s) => {
    try {
      const u = new URL(s);
      return u.href === s && Number(u.port) >= 1024;
    } catch {
      return false;
    }
  });
const record = {
  name: z.string().trim().min(1).max(64),
  redirect,
  rights: z.array(right).min(1).max(64),
  expires: z.number().int().positive(),
};
const registration = z.union([
  // Existing registrations always have a mandatory proof key.
  z.strictObject({
    ...record,
    mode: z.literal("dpop").optional(),
    thumb: fingerprint,
  }),
  z
    .strictObject({
      ...record,
      mode: z.literal("bearer"),
      acknowledgeReplay: z.literal(true),
    })
    .refine((c) => c.rights.every((r) => r.operation.endsWith(".read"))),
]);
export type Client = z.infer<typeof registration>;
const settings = z.strictObject({
  enabled: z.boolean(),
  host: z.literal("127.0.0.1"),
  port: z.number().int().min(1024).max(65535),
});
const admin = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("certificate"),
    previous: z.string().length(95).nullable(),
  }),
  z.strictObject({ action: z.literal("configure"), settings }),
  z.strictObject({ action: z.literal("register"), client: registration }),
  z.strictObject({ action: z.literal("revoke"), id: appId }),
  z.strictObject({
    action: z.literal("consent"),
    id: appId,
    allow: z.boolean(),
  }),
  z.strictObject({ action: z.literal("status") }),
  z.strictObject({
    action: z.literal("options"),
    project: appId,
    assistant: appId.optional(),
  }),
  z.strictObject({
    action: z.literal("pick"),
    project: appId,
    assistant: appId,
    root: z.string().min(1).max(4096),
    path: z.string().min(1).max(4096),
    kind: z.enum(["file", "folder"]),
  }),
  z.strictObject({ action: z.literal("forget"), id: appId }),
]);
const grantRequest = z.strictObject({
  response_type: z.literal("code"),
  client_id: appId,
  redirect_uri: redirect,
  code_challenge_method: z.literal("S256"),
  code_challenge: fingerprint,
  resource: z.string(),
  scope: z.string().max(512),
  // Opaque visible ASCII after form decoding (including padded Base64).
  state: z.string().regex(/^[\x21-\x7e]{16,512}$/),
  dpop_jkt: fingerprint.optional(),
});
const base = { client_id: appId, resource: z.string(), siaas_peer: fingerprint.optional() };
const exchange = z.discriminatedUnion("grant_type", [
  z.strictObject({
    ...base,
    grant_type: z.literal("authorization_code"),
    code: fingerprint,
    code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
    redirect_uri: redirect,
  }),
  z.strictObject({
    ...base,
    grant_type: z.literal("refresh_token"),
    refresh_token: fingerprint,
    scope: z.string().optional(),
  }),
]);
const revocation = z.strictObject({
  client_id: appId,
  token: fingerprint,
  token_type_hint: z.enum(["access_token", "refresh_token"]).optional(),
});
function permitted(scope: string, c: Client) {
  const list = scope.split(" ").map((s) => op.parse(s));
  if (
    new Set(list).size !== list.length ||
    list.some(
      (s) => !c.rights.some((r) => r.operation === s && r.decision !== "deny"),
    )
  )
    throw Error();
  return list;
}
type Ticket = {
  binding: string;
  client: string;
  scope: string;
  challenge: string;
  expires: number;
};
type Consent = { client: string; scope: string; finish: (ok: boolean) => void };
type Session = {
  binding: string;
  client: string;
  scope: string;
  expires: number;
};
const rotationLimit = 4096;
const retainedLimit = 32 * rotationLimit;
const callLimit = 100000;
// Stateless reservation avoids a cross-profile registry and races during enrollment.
export function instancePort(secondary: boolean, port: number) {
  return Number.isInteger(port) && port >= 1024 && port <= 65535 &&
    secondary === (port >= 28000 && port <= 28999);
}
export class Security {
  private readonly secondary: boolean;
  private readonly profileBinding: string;
  private readonly sql;
  private pending = new Map<string, Consent>();
  private codes = new Map<string, Ticket>();
  private access = new Map<string, Session>();
  constructor(
    private readonly directory: string,
    private interactive: boolean,
  ) {
    this.secondary = basename(dirname(directory)) === ".siaas-personal-1.1.0-rc.9.1-secondary";
    const file = statSync(join(directory, "siaas.sqlite"), { bigint: true });
    const binding = digest(
      [
        directory,
        file.dev,
        file.ino,
        process.env.SIAAS_INSTALLATION_ID ?? "",
      ].join("|"),
    );
    this.profileBinding = binding;
    const sql = (this.sql = privateStore(
      directory,
      "authorization",
      interactive,
    ));
    try {
      if (interactive) {
        sql.exec(`CREATE TABLE IF NOT EXISTS config(id INTEGER PRIMARY KEY CHECK(id=1),binding TEXT,value TEXT) STRICT;
       CREATE TABLE IF NOT EXISTS identity(id INTEGER PRIMARY KEY CHECK(id=1),pem TEXT NOT NULL) STRICT;
       CREATE TABLE IF NOT EXISTS clients(id TEXT PRIMARY KEY,policy TEXT,last_used INTEGER,refresh TEXT UNIQUE,scope TEXT,until INTEGER) STRICT;
       CREATE TABLE IF NOT EXISTS selections(id TEXT PRIMARY KEY,project TEXT,assistant TEXT,selection TEXT) STRICT;
       CREATE TABLE IF NOT EXISTS admission(id INTEGER PRIMARY KEY CHECK(id=1),calls INTEGER NOT NULL) STRICT;
       INSERT OR IGNORE INTO admission SELECT 1,0 WHERE NOT EXISTS (SELECT 1 FROM config);
       CREATE TABLE IF NOT EXISTS proofs(id TEXT PRIMARY KEY,until INTEGER) STRICT;
       CREATE INDEX IF NOT EXISTS proof_expiry ON proofs(until);
       CREATE TABLE IF NOT EXISTS spent(id TEXT PRIMARY KEY,client TEXT,until INTEGER) STRICT;
       CREATE INDEX IF NOT EXISTS spent_by_client ON spent(client);
       CREATE INDEX IF NOT EXISTS spent_expiry ON spent(until);`);
        sql
          .prepare("INSERT OR IGNORE INTO config VALUES(1,?,?)")
          .run(
            binding,
            JSON.stringify({ enabled: false, host: "127.0.0.1", port: this.secondary ? 28976 : 8976 }),
          );
      }
      if (
        sql.prepare("SELECT binding FROM config WHERE id=1").get()?.binding !==
        binding
      )
        throw Error();
      this.config();
    } catch {
      sql.close();
      throw Error("Unavailable MCP policy");
    }
  }
  config() {
    const current = settings.parse(
      JSON.parse(
        String(
          this.sql.prepare("SELECT value FROM config WHERE id=1").get()?.value,
        ),
      ),
    );
    if (!instancePort(this.secondary, current.port)) throw Error("Invalid instance port");
    return current;
  }
  private certificate() {
    const row = this.sql.prepare("SELECT pem FROM identity WHERE id=1").get();
    return row ? publicIdentity(String(row.pem)) : null;
  }
  tls() {
    const cert = this.certificate();
    if (!cert) throw Error("Desktop certificate required");
    return serverIdentity(this.directory, cert.pem);
  }
  // Bind even persisted refresh digests to the exact grant and HTTPS issuer.
  private binding(id: string, c: Client) {
    return digest(JSON.stringify([this.issuer, this.resource, id, c]));
  }
  bearerEnabled() {
    return (
      this.sql
        .prepare(
          "SELECT 1 FROM clients WHERE json_extract(policy,'$.mode')='bearer' AND json_extract(policy,'$.expires')>? LIMIT 1",
        )
        .get(Date.now()) !== undefined
    );
  }
  // Public, per-activation discriminator. No filesystem or local control identity.
  get peerMetadata() {
    return {
      siaas_instance: this.secondary ? "secondary" : "primary",
      siaas_peer: digest(JSON.stringify(["siaas-peer-v1", this.profileBinding, this.issuer, this.certificate()?.fingerprint])),
    };
  }
  get issuer() {
    return "https://127.0.0.1:" + this.config().port;
  }
  get resource() {
    return this.issuer + "/mcp";
  }
  private client(id: string) {
    if (!this.config().enabled) throw Error();
    const c = registration.parse(
      JSON.parse(
        String(
          this.sql.prepare("SELECT policy FROM clients WHERE id=?").get(id)
            ?.policy,
        ),
      ),
    );
    if (c.expires <= Date.now()) throw Error();
    return c;
  }
  private clear(id?: string) {
    for (const [k, v] of this.pending)
      if (!id || v.client === id) {
        this.pending.delete(k);
        v.finish(false);
      }
    for (const m of [this.codes, this.access])
      for (const [k, v] of m) if (!id || v.client === id) m.delete(k);
  }
  // Composition root only. No administration methods are registered as MCP capabilities.
  administer(req: Request, input: unknown, db?: LocalDatabase) {
    requireDesktop(req);
    if (req.method !== "POST") throw Error();
    const cmd = admin.parse(input);
    if (!this.interactive && cmd.action !== "revoke") throw Error();
    switch (cmd.action) {
      case "options": {
        if (!db || !this.config().enabled) throw Error();
        const { project, assistant } = cmd;
        const picks = assistant
          ? this.sql
              .prepare(
                "SELECT id,selection FROM selections WHERE project=? AND assistant=?",
              )
              .all(project, assistant)
              .map((row) => ({
                id: String(row.id),
                label: basename(JSON.parse(String(row.selection)).path),
              }))
          : [];
        return { choices: options(db, project, assistant, picks) };
      }
      case "pick": {
        if (
          !db ||
          !this.config().enabled ||
          Number(
            this.sql.prepare("SELECT count(*) n FROM selections").get()?.n,
          ) >= 128
        )
          throw Error();
        owned(db, cmd.project, cmd.assistant);
        const pick = captureSelection(db, cmd.path, cmd.root, cmd.kind);
        const id = randomUUID();
        this.sql.prepare("INSERT INTO selections VALUES(?,?,?,?)").run(
          id,
          cmd.project,
          cmd.assistant,
          JSON.stringify(pick, (_, v) =>
            typeof v === "bigint" ? String(v) : v,
          ),
        );
        return { id };
      }
      case "forget": {
        this.sql.prepare("DELETE FROM selections WHERE id=?").run(cmd.id);
        return { removed: true };
      }
      case "certificate": {
        // Explicit compare-and-replace while disabled. Never silently replace a
        // pin on restart, expiry or key loss. A torn change fails key matching.
        if (
          this.config().enabled ||
          (this.certificate()?.fingerprint ?? null) !== cmd.previous
        )
          throw Error();
        const pem = provision(this.directory);
        this.clear();
        this.sql.exec("BEGIN IMMEDIATE");
        try {
          this.sql.exec(
            "UPDATE clients SET scope=NULL,refresh=NULL,until=NULL;",
          );
          this.sql
            .prepare("INSERT OR REPLACE INTO identity VALUES(1,?)")
            .run(pem);
          this.sql.exec("COMMIT");
        } catch (e) {
          this.sql.exec("ROLLBACK");
          throw e;
        }
        return { certificate: publicIdentity(pem) };
      }
      case "configure": {
        // Acquire the writer before reading the transition. A busy COMMIT
        // still owns a transaction until it is explicitly rolled back.
        let result;
        this.sql.exec("BEGIN IMMEDIATE");
        try {
          if (!instancePort(this.secondary, cmd.settings.port)) throw Error("Invalid instance port");
          const old = this.config();
          if (
            old.port !== cmd.settings.port &&
            (old.enabled || cmd.settings.enabled)
          )
            throw Error("Disable before changing the listener port");
          if (cmd.settings.enabled) this.tls();
          if (
            old.port !== cmd.settings.port &&
            this.sql
              .prepare(
                "SELECT 1 FROM clients WHERE json_extract(policy,'$.redirect') LIKE ? LIMIT 1",
              )
              .get("http://127.0.0.1:" + cmd.settings.port + "/%")
          )
            throw Error();
          // Every supported port change also ends in the disabled state.
          if (!cmd.settings.enabled)
            this.sql.exec(
              "UPDATE clients SET scope=NULL,refresh=NULL,until=NULL;",
            );
          const updated = this.sql
            .prepare("UPDATE config SET value=? WHERE id=1")
            .run(JSON.stringify(cmd.settings));
          if (updated.changes !== 1) throw Error("Configuration unavailable");
          // Finish all fallible status reads before committing. Project the
          // cleared state without cancelling a live consent or dropping keys.
          result = this.snapshot(!cmd.settings.enabled);
          this.sql.exec("COMMIT");
        } catch (error) {
          if (this.sql.isTransaction) this.sql.exec("ROLLBACK");
          throw error;
        }
        if (!cmd.settings.enabled) this.clear();
        return result;
      }
      case "register": {
        const c = cmd.client;
        if (!instancePort(this.secondary, Number(new URL(c.redirect).port)))
          throw Error("Invalid instance callback");
        const seen = new Set<string>();
        for (const r of c.rights) {
          const key = JSON.stringify([
            r.operation,
            r.project,
            r.assistant,
            r.resource,
          ]);
          if (seen.has(key)) throw Error();
          seen.add(key);
          if (db && r.project) owned(db, r.project, r.assistant);
          if (
            r.operation === "knowledge.link" &&
            !this.selection(r.resource!, r.project!, r.assistant!)
          )
            throw Error();
        }
        this.sql.prepare("DELETE FROM spent WHERE until<=?").run(Date.now());
        if (
          !this.config().enabled ||
          c.expires <= Date.now() ||
          c.expires > Date.now() + 30 * 86400000 ||
          new URL(c.redirect).host === new URL(this.issuer).host ||
          Number(this.sql.prepare("SELECT count(*) n FROM clients").get()?.n) >=
            32
        )
          throw Error();
        const id = randomUUID();
        this.sql
          .prepare("INSERT INTO clients(id,policy) VALUES(?,?)")
          .run(id, JSON.stringify(c));
        return { id };
      }
      case "revoke":
        this.sql.prepare("DELETE FROM clients WHERE id=?").run(cmd.id);
        this.clear(cmd.id);
        return { revoked: true };
      case "consent": {
        const item = this.pending.get(cmd.id);
        if (!item) throw Error();
        this.pending.delete(cmd.id);
        item.finish(cmd.allow);
        break;
      }
    }
    return this.snapshot();
  }
  private snapshot(invalidate = false) {
    // Keep shutdown and revocation available even for a damaged public row.
    let certificate = null,
      damaged = false,
      valid = false;
    try {
      certificate = this.certificate();
    } catch {
      damaged = true;
    }
    if (certificate) {
      try {
        this.tls();
        valid = true;
      } catch {
        /* Missing, mismatched or expired. */
      }
    }
    const now = Date.now();
    const leases = new Map(
      invalidate
        ? []
        : Array.from(this.access.values(), (s) => [s.client, s.expires]),
    );
    return {
      instance: this.secondary ? "secondary" : "primary",
      settings: this.config(),
      damaged,
      certificate: certificate && { ...certificate, valid },
      calls: this.sql.prepare("SELECT calls FROM admission WHERE id=1").get()
        ?.calls,
      clients: this.sql
        .prepare("SELECT id,policy,last_used,until FROM clients")
        .all()
        .map((row) => ({
          id: row.id,
          lastUsed: row.last_used,
          accessUntil:
            (leases.get(String(row.id)) ?? 0) > now
              ? leases.get(String(row.id))
              : null,
          refreshUntil: row.until,
          ...registration.parse(JSON.parse(String(row.policy))),
        })),
      pending: invalidate
        ? []
        : Array.from(this.pending, ([id, { client, scope }]) => ({
            id,
            client,
            scope,
          })),
    };
  }
  async authorize(input: unknown, signal: AbortSignal) {
    const q = grantRequest.parse(input),
      c = this.client(q.client_id);
    if (
      !this.interactive ||
      q.resource !== this.resource ||
      q.redirect_uri !== c.redirect ||
      (q.dpop_jkt && (c.mode === "bearer" || q.dpop_jkt !== c.thumb)) ||
      this.pending.size >= 4
    )
      throw Error();
    permitted(q.scope, c);
    const binding = this.binding(q.client_id, c);
    const id = randomUUID();
    const allow = await new Promise<boolean>((resolve) => {
      const abort = () => finish(false);
      const finish = (ok: boolean) => {
        signal.removeEventListener("abort", abort);
        this.pending.delete(id);
        resolve(ok);
      };
      this.pending.set(id, { client: q.client_id, scope: q.scope, finish });
      signal.addEventListener("abort", abort, { once: true });
      if (signal.aborted) abort();
    });
    signal.throwIfAborted();
    const url = new URL(c.redirect);
    url.searchParams.set("state", q.state);
    url.searchParams.set("iss", this.issuer);
    if (!allow) url.searchParams.set("error", "access_denied");
    else {
      if (binding !== this.binding(q.client_id, this.client(q.client_id)))
        throw Error();
      const code = token();
      // A fresh consent supersedes the old refresh family, including while
      // the new code is in transit.
      this.invalidate(q.client_id);
      this.codes.set(digest(code), {
        client: q.client_id,
        binding,
        expires: Date.now() + 60000,
        scope: q.scope,
        challenge: q.code_challenge,
      });
      url.searchParams.set("code", code);
    }
    return url.href;
  }
  private consume(p: Awaited<ReturnType<typeof proof>>, client: string) {
    const c = this.client(client);
    if (c.mode === "bearer" || p.thumb !== c.thumb || p.until <= Date.now())
      throw Error();
    this.sql.prepare("DELETE FROM proofs WHERE until<=?").run(Date.now());
    this.sql.prepare("INSERT INTO proofs VALUES(?,?)").run(p.id, p.until);
    return c;
  }
  private async credential(id: string, jwt: string | undefined, route: string) {
    const c = this.client(id);
    if (c.mode === "bearer") {
      if (jwt !== undefined) throw Error();
      return c;
    }
    if (!jwt) throw Error();
    return this.consume(await proof(jwt, this.issuer + route), id);
  }
  async issue(input: unknown, jwt: string | undefined, signal: AbortSignal) {
    const q = exchange.parse(input);
    if (q.resource !== this.resource) throw Error();
    const id = q.client_id,
      c = await this.credential(id, jwt, "/token");
    signal.throwIfAborted();
    const binding = this.binding(id, c);
    if (q.siaas_peer !== undefined && (c.mode === "bearer" || q.siaas_peer !== this.peerMetadata.siaas_peer)) throw Error();
    if (
      q.resource !== this.resource ||
      binding !== this.binding(id, this.client(id))
    )
      throw Error();
    const refreshDigest = (value: string) => digest(binding + "." + value);
    const now = Date.now();
    let scope: string,
      until = Math.min(c.expires, now + 7 * 86400000);
    if (q.grant_type === "authorization_code") {
      const key = digest(q.code),
        ticket = this.codes.get(key);
      if (
        !ticket ||
        ticket.client !== id ||
        ticket.binding !== binding ||
        q.redirect_uri !== c.redirect ||
        ticket.expires <= now ||
        ticket.challenge !== digest(q.code_verifier)
      )
        throw Error();
      this.codes.delete(key);
      scope = ticket.scope;
    } else {
      const key = refreshDigest(q.refresh_token);
      const row = this.sql
        .prepare("SELECT scope,until FROM clients WHERE id=? AND refresh=?")
        .get(id, key);
      if (!row) {
        if (
          this.sql
            .prepare("SELECT 1 FROM spent WHERE client=? AND id=? AND until>?")
            .get(id, key, now)
        )
          this.invalidate(id);
        throw Error();
      }
      if (
        Number(row.until) <= now ||
        (q.scope !== undefined && q.scope !== row.scope)
      )
        throw Error();
      scope = String(row.scope);
      until = Number(row.until);
    }
    permitted(scope, c);
    const refresh = token(),
      access = token();
    let remaining: number;
    this.sql.exec("BEGIN IMMEDIATE");
    try {
      this.sql.prepare("DELETE FROM spent WHERE until<=?").run(now);
      // Consent, disable and revocation do not retire replay evidence.
      // Keep registration churn bounded even when old principals are gone.
      remaining = Math.min(
        rotationLimit -
          Number(
            this.sql
              .prepare("SELECT count(*) n FROM spent WHERE client=?")
              .get(id)?.n,
          ),
        retainedLimit -
          Number(this.sql.prepare("SELECT count(*) n FROM spent").get()?.n),
      );
      if (!(remaining > 0)) throw Error("Refresh capacity exhausted");
      if (q.grant_type === "refresh_token") {
        this.sql
          .prepare("INSERT INTO spent VALUES(?,?,?)")
          .run(refreshDigest(q.refresh_token), id, until);
        remaining--;
      }
      this.sql
        .prepare("UPDATE clients SET scope=?,refresh=?,until=? WHERE id=?")
        .run(scope, refreshDigest(refresh), until, id);
      this.sql.exec("COMMIT");
    } catch (e) {
      this.sql.exec("ROLLBACK");
      throw e;
    }
    this.clear(id);
    const expires = Math.min(
      until,
      now + (c.mode === "bearer" ? 120000 : 300000),
    );
    this.access.set(digest(access), { client: id, scope, expires, binding });
    return {
      ...(q.siaas_peer !== undefined && c.mode !== "bearer" ? {
        ...this.peerMetadata, iss:this.issuer, resource:this.resource,
        siaas_jkt:c.thumb, siaas_until:until,
      } : {}),
      access_token: access,
      token_type: c.mode === "bearer" ? "Bearer" : "DPoP",
      expires_in: Math.floor((expires - now) / 1000),
      refresh_token: refresh,
      ...(remaining <= 128 ? { siaas_refresh_remaining: remaining } : {}),
      scope,
    };
  }
  private invalidate(id: string) {
    this.clear(id);
    this.sql
      .prepare(
        "UPDATE clients SET refresh=NULL,scope=NULL,until=NULL WHERE id=?",
      )
      .run(id);
  }
  async revoke(input: unknown, jwt: string | undefined) {
    const q = revocation.parse(input),
      id = q.client_id;
    const c = await this.credential(id, jwt, "/revoke");
    const key = digest(q.token);
    if (
      this.access.get(key)?.client === id ||
      this.sql
        .prepare("SELECT 1 FROM clients WHERE id=? AND refresh=?")
        .get(id, digest(this.binding(id, c) + "." + q.token))
    )
      this.invalidate(id);
  }
  async authenticate(
    db: LocalDatabase,
    header: string,
    jwt: string | undefined,
  ) {
    const parsed = /^(DPoP|Bearer) ([\w-]{43})$/i.exec(header);
    if (!parsed) throw Error();
    const access = parsed[2];
    const key = digest(access),
      session = this.access.get(key);
    if (!session || session.expires <= Date.now()) throw Error();
    const id = session.client,
      c = this.client(id);
    if (c.mode === "bearer") {
      if (parsed[1].toLowerCase() !== "bearer" || jwt !== undefined)
        throw Error();
    } else {
      if (parsed[1].toLowerCase() !== "dpop" || !jwt) throw Error();
      this.consume(await proof(jwt, this.resource, access), id);
    }
    const current = (): ApplicationGrant | undefined => {
      if (session !== this.access.get(key) || session.expires <= Date.now())
        return;
      let c: Client;
      try {
        c = this.client(id);
        if (session.binding !== this.binding(id, c)) return;
      } catch {
        return;
      }
      return {
        profile: db,
        kind: "mcp",
        subject: id,
        enabled: true,
        generation: 1,
        expires: Math.min(c.expires, session.expires),
        rights: c.rights,
        scopes: permitted(session.scope, c),
      };
    };
    if (!current()) throw Error();
    this.sql
      .prepare("UPDATE clients SET last_used=? WHERE id=?")
      .run(Date.now(), id);
    return {
      current,
      resource: (key: string, project?: string, assistant?: string) => {
        if (!project || !assistant || !current()) return;
        return this.selection(key, project, assistant);
      },
    };
  }
  private selection(
    id: string,
    project: string,
    assistant: string,
  ): Picked | undefined {
    const row = this.sql
      .prepare(
        "SELECT selection FROM selections WHERE id=? AND project=? AND assistant=?",
      )
      .get(id, project, assistant);
    if (!row) return;
    const value = JSON.parse(String(row.selection));
    return {
      ...value,
      ino: BigInt(value.ino),
      dev: BigInt(value.dev),
      rootIno: BigInt(value.rootIno),
      rootDev: BigInt(value.rootDev),
    };
  }
  // Never evict idempotency receipts to make space. Count even rejected
  // effect attempts, independently of access token and process lifetime.
  admit() {
    return (
      this.sql
        .prepare(
          "UPDATE admission SET calls=calls+1 WHERE id=1 AND calls>=0 AND calls<?",
        )
        .run(callLimit).changes === 1
    );
  }
  admissionWarning() {
    const used = Number(
      this.sql.prepare("SELECT calls FROM admission WHERE id=1").get()?.calls,
    );
    if (used >= callLimit - 1000) return callLimit - used;
  }
  reset() {
    this.clear();
  }
  close() {
    this.clear();
    this.sql.close();
  }
}
