"use client";
import { useEffect, useState } from "react";
import {
  Button,
  Field,
  Input,
  Select,
  Checkbox,
  RadioGroup,
  Radio,
} from "@fluentui/react-components";
import { readRequest } from "./personal-pairing";
import { PermissionSelector } from "./settings-controls";
import type { Choices, Right, Scope } from "@/lib/local/inbound/settings";

export type Context = {
  t: (en: string, it: string) => string;
  projects: { id: string; name: string }[];
  assistants: { id: string; name: string; project_id: string }[];
};
export async function administer<T>(
  action: string,
  data: object = {},
  signal?: AbortSignal,
): Promise<T> {
  const res = await fetch("/api/local/mcp-server", {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...data }),
    signal: signal ?? AbortSignal.timeout(15000),
  });
  if (!res.ok) throw Error("Unavailable");
  return res.json();
}
export function describe(r: Right, { t, projects, assistants }: Context) {
  return [
    r.operation,
    projects.find((p) => p.id === r.project)?.name ?? r.project,
    assistants.find((a) => a.id === r.assistant)?.name ?? r.assistant,
    r.resource,
    r.decision === "allow"
      ? t("Allow", "Consenti")
      : r.decision === "ask"
        ? t("Ask", "Chiedi")
        : t("Deny", "Nega"),
  ]
    .filter(Boolean)
    .join(" · ");
}
const needs: Partial<Record<Scope, Scope>> = {
  "projects.import": "assistants.create",
  "actions.execute": "assistants.execute",
};
function same(a: Right, b: Right) {
  return (
    a.operation === b.operation &&
    a.project === b.project &&
    a.assistant === b.assistant &&
    a.resource === b.resource
  );
}

export function Enrollment({
  context,
  port,
  fingerprint,
  busy,
  close,
  register,
}: {
  context: Context;
  port: number;
  fingerprint: string;
  busy: boolean;
  close: () => void;
  register: (client: object) => void;
}) {
  const { t, projects, assistants } = context;
  const [name, setName] = useState(""),
    [redirect, setRedirect] = useState(""),
    [thumb, setThumb] = useState(""),
    [bearer, setBearer] = useState(false),
    [risk, setRisk] = useState(false),
    [days, setDays] = useState(7);
  const [project, setProject] = useState(""),
    [assistant, setAssistant] = useState(""),
    [operation, setOperation] = useState<Scope>("projects.read"),
    [resource, setResource] = useState("");
  const [rights, setRights] = useState<Right[]>([]),
    [decision, setDecision] = useState<Right["decision"]>("allow");
  const [choices, setChoices] = useState<Choices>({}),
    [error, setError] = useState(false),
    [refresh, reload] = useState(0);
  const [root, setRoot] = useState(""),
    [file, setFile] = useState(""),
    [working, setWorking] = useState(false);
  const global = project === "global";
  useEffect(() => {
    setChoices({});
    setResource("");
    setError(false);
    if (!project || global) return;
    const ctrl = new AbortController();
    administer<{ choices: Choices }>(
      "options",
      { project, assistant: assistant || undefined },
      AbortSignal.any([ctrl.signal, AbortSignal.timeout(10000)]),
    )
      .then((data) => {
        if (!ctrl.signal.aborted) setChoices(data.choices);
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setError(true);
      });
    return () => ctrl.abort();
  }, [project, assistant, refresh, global]);
  const ops = global
    ? (["projects.create"] as Scope[])
    : (Object.keys(choices) as Scope[]).filter(
        (op) => !bearer || op.endsWith(".read"),
      );
  const items = choices[operation] ?? [],
    item = items.find((r) => r.id === resource);
  const right: Right = {
    operation,
    decision,
    ...(!global ? { project } : {}),
    ...(assistant ? { assistant } : {}),
    ...(item ? { resource: item.id, digest: item.digest } : {}),
  };
  const missing = (r: Right) =>
    r.decision !== "deny" &&
    needs[r.operation] &&
    !rights.some(
      (a) =>
        a.operation === needs[r.operation] &&
        a.project === r.project &&
        a.assistant === r.assistant &&
        a.decision !== "deny",
    );
  const canAdd =
    ops.includes(operation) &&
    (!items.length || !!item) &&
    rights.length < 64 &&
    !rights.some((x) => same(x, right)) &&
    !missing(right);
  const secondary = port >= 28000 && port <= 28999;
  const range = secondary ? "28000–28999" : "1024–27999 / 29000–65535";
  const callback =
    /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})\/[A-Za-z0-9_/-]+$/.exec(redirect);
  const valid =
    callback &&
    +callback[1] >= 1024 &&
    +callback[1] <= 65535 &&
    +callback[1] !== port &&
    secondary === (+callback[1] >= 28000 && +callback[1] <= 28999) &&
    redirect.length <= 512;
  const [imported, setImported] = useState(false),
    [compared, setCompared] = useState(false),
    [invalid, setInvalid] = useState(false);
  async function fill(file: File) {
    setWorking(true);
    setInvalid(false);
    try {
      if (file.size > 768) throw Error();
      const request = readRequest(await file.text(), port, fingerprint);
      setName(
        secondary
          ? t("Personal Primary", "Personal Principale")
          : t("Personal Secondary", "Personal Secondaria"),
      );
      setRedirect(request.callback);
      setThumb(request.thumb);
      setCompared(false);
      setImported(true);
    } catch {
      setInvalid(true);
    } finally {
      setWorking(false);
    }
  }
  const ready =
    (!imported || compared) &&
    name.trim() &&
    valid &&
    (bearer ? risk : /^[A-Za-z0-9_-]{43}$/.test(thumb)) &&
    rights.some((r) => r.decision !== "deny") &&
    !rights.some(missing);
  function resetTarget(p: string, a = "") {
    setProject(p);
    setAssistant(a);
    setChoices({});
    setResource("");
    setOperation(
      p === "global"
        ? "projects.create"
        : a
          ? "assistants.read"
          : "projects.read",
    );
    setDecision("allow");
    setRoot("");
    setFile("");
  }
  async function selection(forget = false) {
    setWorking(true);
    setError(false);
    try {
      if (forget) {
        if (
          !window.confirm(
            t(
              "Remove this reference for all clients?",
              "Rimuovere questo riferimento per tutti i client?",
            ),
          )
        )
          return;
        await administer("forget", { id: resource });
      } else {
        const path = file
          ? root + (root.includes("\\") ? "\\" : "/") + file
          : root;
        await administer("pick", {
          project,
          assistant,
          kind: file ? "file" : "folder",
          path,
          root,
        });
      }
      setRoot("");
      setFile("");
      reload((v) => v + 1);
      setOperation("knowledge.link");
    } catch {
      setError(true);
    } finally {
      setWorking(false);
    }
  }
  return (
    <fieldset className="mcp-stack" disabled={busy || working}>
      <legend>{t("New client", "Nuovo client")}</legend>
      {!bearer &&
        !imported &&
        !name &&
        !redirect &&
        !thumb &&
        !rights.length &&
        !project && (
          <div className="mcp-note">
            <Field
              label={t(
                "Import a Personal request",
                "Importa richiesta Personal",
              )}
              hint={t(
                "Optional. Select the public JSON from the other instance or enter the values below.",
                "Facoltativo. Seleziona il JSON pubblico dell’altra istanza oppure compila i campi sotto.",
              )}
            >
              <div className="mcp-line">
                <Button
                  type="button"
                  onClick={(e) =>
                    (
                      e.currentTarget.nextElementSibling as HTMLInputElement
                    ).click()
                  }
                >
                  {t("Select JSON", "Seleziona JSON")}
                </Button>
                <input
                  hidden
                  type="file"
                  accept=".json"
                  onChange={(e) => {
                    const f = e.currentTarget.files?.[0];
                    e.currentTarget.value = "";
                    if (f) void fill(f);
                  }}
                />
              </div>
            </Field>
            {invalid && (
              <p role="alert">
                {t(
                  "Wrong request, port or certificate. Export a fresh request from the other instance.",
                  "Richiesta, porta o certificato errati. Esporta una nuova richiesta dall’altra istanza.",
                )}
              </p>
            )}
          </div>
        )}
      {imported && (
        <div className="mcp-note">
          <strong>
            {t("Compare on the other instance", "Confronta sull’altra istanza")}
          </strong>
          <p>{t("Exact OAuth callback", "Callback OAuth esatto")}</p>
          <code>{redirect}</code>
          <p>
            {t("DPoP public key thumbprint", "Impronta chiave pubblica DPoP")}
          </p>
          <code>{thumb}</code>
          <Checkbox
            checked={compared}
            onChange={(_, d) => setCompared(d.checked === true)}
            label={t(
              "I compared both public values with the source",
              "Ho confrontato entrambi i valori pubblici con l’origine",
            )}
          />
        </div>
      )}
      <div className="mcp-grid">
        <Field label={t("Client name", "Nome client")}>
          <Input
            maxLength={64}
            value={name}
            onChange={(_, d) => setName(d.value)}
          />
        </Field>
        <Field label={t("Registration expires in", "Scadenza registrazione")}>
          <Select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
          >
            {[1, 7, 14, 30].map((n) => (
              <option key={n} value={n}>
                {n} {n === 1 ? t("day", "giorno") : t("days", "giorni")}
              </option>
            ))}
          </Select>
        </Field>
      </div>
      {!imported && (
        <>
          <Field
            label={t("Exact OAuth callback", "Callback OAuth esatto")}
            hint={t(
              `Use http://127.0.0.1 with a separate port (${range}) and an exact path.`,
              `Usa http://127.0.0.1 con una porta diversa (${range}) e un percorso esatto.`,
            )}
          >
            <Input
              value={redirect}
              maxLength={512}
              placeholder={
                secondary
                  ? "http://127.0.0.1:28001/callback"
                  : "http://127.0.0.1:45672/callback"
              }
              onChange={(_, d) => setRedirect(d.value)}
            />
          </Field>
          <Field label={t("Authentication", "Autenticazione")}>
            <RadioGroup
              layout="horizontal"
              value={bearer ? "bearer" : "dpop"}
              onChange={(_, d) => {
                setBearer(d.value === "bearer");
                setRisk(false);
                setThumb("");
                setRights([]);
                resetTarget("");
              }}
            >
              <Radio
                value="dpop"
                label={t("DPoP (recommended)", "DPoP (consigliato)")}
              />
              <Radio
                value="bearer"
                label={t("Bearer · read only", "Bearer · sola lettura")}
              />
            </RadioGroup>
          </Field>
          {bearer ? (
            <div className="mcp-note">
              <p>
                {t(
                  "Anyone with a copied access token can reuse it for up to 120 seconds. Protect refresh tokens too. Local HTTPS only.",
                  "Chiunque copi un token di accesso può riutilizzarlo fino a 120 secondi. Proteggi anche i token di rinnovo. Solo HTTPS locale.",
                )}
              </p>
              <Checkbox
                label={t(
                  "I accept the replay risk for this client",
                  "Accetto il rischio di riutilizzo per questo client",
                )}
                checked={risk}
                onChange={(_, d) => setRisk(d.checked === true)}
              />
            </div>
          ) : (
            <Field
              label={t(
                "ES256 public key thumbprint",
                "Impronta della chiave pubblica ES256",
              )}
              hint={t(
                "43 base64url characters. Never enter a private key.",
                "43 caratteri base64url. Non inserire mai una chiave privata.",
              )}
            >
              <Input
                maxLength={43}
                value={thumb}
                onChange={(_, d) => setThumb(d.value)}
              />
            </Field>
          )}
        </>
      )}
      <strong>{t("Permissions", "Permessi")}</strong>
      <p className="settings-hint">
        {t(
          "Unlisted access is denied. Ask blocks unattended operations. Project rules still apply. Changing mode clears this draft’s permissions.",
          "Gli accessi non elencati sono negati. Chiedi blocca le operazioni senza approvazione. Restano valide le regole del progetto. Il cambio di modalità azzera i permessi della bozza.",
        )}
      </p>
      <div className="mcp-grid">
        <Field label={t("Project", "Progetto")}>
          <Select value={project} onChange={(e) => resetTarget(e.target.value)}>
            <option value="">{t("Select…", "Seleziona…")}</option>
            {projects.map((p) => (
              <option value={p.id} key={p.id}>
                {p.name} · {p.id.slice(0, 8)}
              </option>
            ))}
            {!bearer && (
              <option value="global">
                {t(
                  "Create new projects only",
                  "Solo creazione di nuovi progetti",
                )}
              </option>
            )}
          </Select>
        </Field>
        {project && !global && (
          <Field label={t("Assistant", "Assistente")}>
            <Select
              value={assistant}
              onChange={(e) => resetTarget(project, e.target.value)}
            >
              <option value="">
                {t("Project permissions", "Permessi del progetto")}
              </option>
              {assistants
                .filter((a) => a.project_id === project)
                .map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} · {a.id.slice(0, 8)}
                  </option>
                ))}
            </Select>
          </Field>
        )}
      </div>
      {ops.length > 0 && (
        <>
          <Field label={t("Operation scope", "Ambito operazione")}>
            <Select
              value={ops.includes(operation) ? operation : ""}
              onChange={(e) => {
                setOperation(e.target.value as Scope);
                setResource("");
              }}
            >
              {!ops.includes(operation) && (
                <option value="" disabled>
                  {t("Select…", "Seleziona…")}
                </option>
              )}
              {ops.map((op) => (
                <option key={op} value={op}>
                  {op}
                </option>
              ))}
            </Select>
          </Field>
          {items.length > 0 && (
            <Field label={t("Resource", "Risorsa")}>
              <Select
                value={resource}
                onChange={(e) => setResource(e.target.value)}
              >
                <option value="">{t("Select…", "Seleziona…")}</option>
                {items.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.label} · {i.id.slice(-8)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
          <PermissionSelector
            italian={t("en", "it") === "it"}
            name="client-policy"
            value={decision}
            disabled={busy}
            onChange={setDecision}
          />
          {missing(right) && (
            <p role="status">
              {t(
                "Add the required permission first",
                "Aggiungi prima il permesso necessario",
              )}{" "}
              · {needs[operation]}
            </p>
          )}
          <div className="mcp-line">
            <Button
              disabled={!canAdd}
              onClick={() => setRights([...rights, right])}
            >
              {t("Add permission", "Aggiungi permesso")}
            </Button>
          </div>
        </>
      )}
      {!bearer && assistant && (
        <details>
          <summary>
            {t(
              "Local Knowledge references",
              "Riferimenti locali per Knowledge",
            )}
          </summary>
          <div className="mcp-stack">
            <p className="settings-hint">
              {t(
                "Save a folder or one file inside it. Then select knowledge.link and the saved reference. Removing a reference affects every client.",
                "Salva una cartella o un singolo file al suo interno. Poi seleziona knowledge.link e il riferimento salvato. La rimozione vale per tutti i client.",
              )}
            </p>
            <Field label={t("Approved folder", "Cartella approvata")}>
              <Input value={root} onChange={(_, d) => setRoot(d.value)} />
            </Field>
            {typeof window !== "undefined" &&
              window.siaasDesktop?.chooseKnowledgeFolder && (
                <Button
                  onClick={async () => {
                    try {
                      const path =
                        await window.siaasDesktop?.chooseKnowledgeFolder();
                      if (path) setRoot(path);
                    } catch {
                      setError(true);
                    }
                  }}
                >
                  {t("Choose folder", "Scegli cartella")}
                </Button>
              )}
            <Field
              label={t(
                "File name (leave blank for the folder)",
                "Nome file (vuoto per tutta la cartella)",
              )}
            >
              <Input value={file} onChange={(_, d) => setFile(d.value)} />
            </Field>
            <Button
              disabled={
                !root || /[\\/]/.test(file) || file === "." || file === ".."
              }
              onClick={() => selection()}
            >
              {t("Save local reference", "Salva riferimento locale")}
            </Button>
            {operation === "knowledge.link" && item && (
              <Button
                disabled={rights.some((r) => r.resource === resource)}
                onClick={() => selection(true)}
              >
                {t(
                  "Remove selected reference for everyone",
                  "Rimuovi il riferimento per tutti",
                )}
              </Button>
            )}
          </div>
        </details>
      )}
      {error && (
        <p role="alert">
          {t(
            "Cannot verify this selection. Check ownership and the approved folder.",
            "Selezione non verificabile. Controlla la titolarità e la cartella approvata.",
          )}
        </p>
      )}
      {rights.map((r, i) => (
        <div className="mcp-line" key={i}>
          <span>
            {describe(r, context)}
            {missing(r) &&
              " · " + t("Required", "Richiesto") + " " + needs[r.operation]}
          </span>
          <Button onClick={() => setRights(rights.filter((x) => x !== r))}>
            {t("Remove", "Rimuovi")}
          </Button>
        </div>
      ))}
      <div className="mcp-line">
        <Button
          appearance="primary"
          disabled={!ready || busy || working}
          onClick={() =>
            register({
              name,
              redirect,
              expires: Date.now() + days * 86400000,
              rights,
              ...(bearer
                ? { mode: "bearer", acknowledgeReplay: risk }
                : { thumb }),
            })
          }
        >
          {t("Register client", "Registra client")}
        </Button>
        <Button onClick={close}>{t("Cancel", "Annulla")}</Button>
      </div>
    </fieldset>
  );
}
