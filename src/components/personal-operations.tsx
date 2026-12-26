"use client";
import { useEffect, useRef, useState } from "react";
import {
  Button,
  Checkbox,
  Field,
  Input,
  Select,
  Textarea,
} from "@fluentui/react-components";
import { administer } from "./mcp-client-enrollment";

type Tool = {
  capability: string;
  allowed: boolean;
  name: string;
  digest: string;
  fields: string[];
};
type Item = {
  target: Record<string, string>;
  revision: number;
  result: { id: string; name?: string; digest?: string };
};
type Reply = {
  error?: string;
  tools?: Tool[];
  protocol?: string;
  value?: {
    items?: Item[];
    next?: number | null;
    revision?: number;
    result?: unknown;
    correlation?: string;
  };
};
const labels: Record<string, [string, string]> = {
  project: ["Remote project", "Progetto remoto"],
  assistant: ["Remote assistant", "Assistente remoto"],
  resource: ["Authorized reference", "Riferimento autorizzato"],
  expectedRevision: ["Current revision", "Revisione corrente"],
  offset: ["Page offset", "Inizio pagina"],
  name: ["Name", "Nome"],
  description: ["Description", "Descrizione"],
  color: ["Color", "Colore"],
  question: ["Question", "Domanda"],
  language: ["Language", "Lingua"],
  url: ["Public URL", "URL pubblico"],
  digest: ["Approved digest", "Digest approvato"],
  enabled: ["Enabled", "Attivo"],
  instructions: ["Instructions", "Istruzioni"],
  bundle: ["Inert v1 project (JSON)", "Progetto v1 inerte (JSON)"],
};

export function PersonalOperations({
  project,
  italian,
}: {
  project: string;
  italian: boolean;
}) {
  const t = (en: string, it: string) => (italian ? it : en);
  const [peer, setPeer] = useState<{
      thumb: string;
      endpoint: string;
      secondary: boolean;
    }>(),
    [tools, setTools] = useState<Tool[]>([]),
    [name, select] = useState(""),
    [values, set] = useState<Record<string, string>>({}),
    [items, remember] = useState<Record<string, Item[]>>({}),
    [result, show] = useState<Reply["value"]>(),
    [status, note] = useState(""),
    [confirmed, confirm] = useState(false),
    [busy, lock] = useState(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => () => pending.current?.abort(), []);
  const tool = tools.find((x) => x.name === name);
  const list = name.endsWith(".list"),
    effect = tool?.fields.includes("requestId");
  const kind = name.split(".")[0];
  const fields =
    tool?.fields.flatMap((k) =>
      k === "fields"
        ? ["name", "description", "instructions", "color"]
        : k === "requestId" || k === "kind"
          ? []
          : [k],
    ) ?? [];
  function change(k: string, v: string) {
    confirm(false);
    show(undefined);
    note("");
    const item =
      ["project", "assistant", "resource"].includes(k) &&
      !(k === "resource" && name === "knowledge.link") &&
      items[
        k === "project" ? "projects" : k === "assistant" ? "assistants" : kind
      ]?.find(
        (i) =>
          i.result.id === v &&
          (k === "project" ||
            !values.project ||
            i.target.project === values.project) &&
          (k !== "resource" ||
            !values.assistant ||
            !i.target.assistant ||
            i.target.assistant === values.assistant),
      );
    set({
      ...values,
      ...(k === "project"
        ? { assistant: "", resource: "", digest: "", expectedRevision: "" }
        : k === "assistant"
          ? { resource: "", digest: "" }
          : {}),
      [k]: v,
      ...(item
        ? {
            ...item.target,
            expectedRevision: String(item.revision),
            digest: item.result.digest ?? "",
          }
        : {}),
    });
  }
  function reset() {
    setPeer(undefined);
    setTools([]);
    select("");
    set({});
    remember({});
    show(undefined);
    confirm(false);
  }
  async function run(connect: boolean) {
    if (
      pending.current ||
      (!connect && (!peer || !tool?.allowed || !confirmed))
    )
      return;
    const controller = new AbortController();
    pending.current = controller;
    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(18000),
    ]);
    lock(true);
    note("");
    show(undefined);
    confirm(false);
    let sent = false;
    try {
      const base = { localProject: project, confirmed: true };
      if (connect) {
        reset();
        const { trust, instance } = await administer<{
          instance: "primary" | "secondary";
          trust: null | { thumb: string; endpoint: string; until?: number };
        }>("peerStatus", {}, signal);
        if (!trust?.until || trust.until <= Date.now()) {
          note(
            t(
              "Authorize the destination in MCP Server settings first.",
              "Autorizza prima la destinazione nelle impostazioni del server MCP.",
            ),
          );
          return;
        }
        const r = await administer<Reply>(
          "peerDiscover",
          { ...base, thumb: trust.thumb },
          signal,
        );
        if (!r.tools) {
          note(
            r.error === "denied"
              ? t("Permission denied", "Permesso negato")
              : t(
                  "Disconnected. Check the listener and consent.",
                  "Disconnesso. Verifica server e consenso.",
                ),
          );
          return;
        }
        setPeer({
          thumb: trust.thumb,
          endpoint: trust.endpoint,
          secondary: instance === "secondary",
        });
        setTools(r.tools);
        note(
          r.protocol +
            " · " +
            r.tools.filter((x) => x.allowed).length +
            " " +
            t("authorized operations", "operazioni autorizzate"),
        );
        return;
      }
      const args: Record<string, unknown> = {};
      for (const k of fields) {
        const v = values[k];
        if (!v) continue;
        args[k] =
          k === "offset" || k === "expectedRevision"
            ? Number(v)
            : k === "enabled"
              ? v === "true"
              : k === "bundle"
                ? JSON.parse(v)
                : v;
      }
      if (tool!.fields.includes("fields")) {
        const nested: Record<string, unknown> = {};
        for (const k of ["name", "description", "instructions", "color"]) {
          if (k in args) nested[k] = args[k];
          delete args[k];
        }
        args.fields = nested;
      }
      if (tool!.fields.includes("kind")) args.kind = "document";
      if (effect) args.requestId = crypto.randomUUID();
      sent = true;
      const r = await administer<Reply>(
        "peerCall",
        {
          ...base,
          thumb: peer!.thumb,
          name,
          digest: tool!.digest,
          arguments: args,
        },
        signal,
      );
      if (!r.value) {
        if (r.error === "capacity") {
          reset();
          note(
            t(
              "Request refused before execution. The destination profile has reached its call limit. Keep the profile and do not retry.",
              "Richiesta rifiutata prima dell’esecuzione. Il profilo di destinazione ha esaurito le chiamate disponibili. Conserva il profilo e non riprovare.",
            ),
          );
          return;
        }
        if (r.error === "invalid_input") {
          note(t("Check the input", "Controlla i dati"));
          return;
        }

        const denied = ["denied", "approval_required"].includes(r.error ?? "");
        reset();
        note(
          denied
            ? t(
                "Permission denied. Check both projects and the grant.",
                "Permesso negato. Verifica entrambi i progetti e il consenso.",
              )
            : r.error === "uncertain"
              ? unknownResult
              : r.error === "stale"
                ? t(
                    "Revision changed. Read the current project again.",
                    "Revisione cambiata. Rileggi il progetto corrente.",
                  )
                : r.error === "unsupported"
                  ? t("Unsupported operation", "Operazione non supportata")
                  : t(
                      "Disconnected or invalid input. Check before reconnecting.",
                      "Disconnesso o dati non validi. Verifica prima di riconnetterti.",
                    ),
        );
        return;
      }
      if (r.value.items) remember({ ...items, [kind]: r.value.items });
      if (effect) {
        remember({});
        set({});
      }
      show(r.value);
      note(t("Remote result", "Risultato remoto"));
    } catch {
      if (sent || connect) reset();
      note(
        sent
          ? unknownResult
          : connect
            ? t("Disconnected", "Disconnesso")
            : t("Check the input", "Controlla i dati"),
      );
    } finally {
      lock(false);
      pending.current = null;
    }
  }
  const unknownResult = t(
    "Outcome unknown. Check the destination before repeating.",
    "Esito incerto. Controlla la destinazione prima di ripetere.",
  );
  return (
    <details
      onToggle={(e) => {
        if (!e.currentTarget.open) {
          pending.current?.abort();
          reset();
        }
      }}
    >
      <summary>
        {t("Remote Personal operations", "Operazioni Personal remote")}
      </summary>
      <div
        className="ds-entry"
        style={{ minWidth: 0, overflowWrap: "anywhere" }}
      >
        <small>
          {t(
            "Connect first in Settings → MCP Server. Both projects must allow each request. Choose a list operation to select remote resources.",
            "Connettiti prima in Impostazioni → Server MCP. Entrambi i progetti devono consentire la richiesta. Usa una lista per selezionare le risorse remote.",
          )}
        </small>
        <Button disabled={busy} onClick={() => run(true)}>
          {t("Discover authorized operations", "Cerca operazioni autorizzate")}
        </Button>
        {peer && (
          <>
            <strong>
              {t("Remote destination", "Destinazione remota")} ·{" "}
              {peer.secondary
                ? t("Secondary", "Secondaria")
                : t("Primary", "Principale")}{" "}
              · {peer.endpoint}
            </strong>
            <Button
              disabled={busy}
              onClick={() => {
                reset();
                note(t("Disconnected", "Disconnesso"));
              }}
            >
              {t("Clear remote results", "Cancella risultati remoti")}
            </Button>
            <Field label={t("Remote operation", "Operazione remota")}>
              <Select
                value={name}
                disabled={busy}
                onChange={(_, d) => {
                  select(d.value);
                  set({});
                  confirm(false);
                  show(undefined);
                  note("");
                }}
              >
                <option value="">{t("Select", "Seleziona")}</option>
                {tools.map((x) => (
                  <option key={x.name} value={x.name} disabled={!x.allowed}>
                    {x.name}
                    {x.allowed
                      ? ""
                      : t(" · denied locally", " · negata in locale")}
                  </option>
                ))}
              </Select>
            </Field>
            {tool && (
              <details>
                <summary>
                  {t("Approved capability", "Capacità approvata")}
                </summary>
                <code>{tool.capability}</code>
                <p>Digest · {tool.digest}</p>
              </details>
            )}
            {name === "assistants.update" && (
              <small>
                {t(
                  "This replaces the remote assistant’s editable fields, including instructions.",
                  "Questa operazione sostituisce i campi modificabili dell’assistente remoto, incluse le istruzioni.",
                )}
              </small>
            )}
            {tool && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void run(false);
                }}
              >
                {fields.map((k) => {
                  const label = labels[k]?.[italian ? 1 : 0] ?? k;
                  const options =
                    k === "language"
                      ? ["en", "it"]
                      : k === "enabled"
                        ? ["true", "false"]
                        : undefined;
                  const choices = items[
                    k === "project"
                      ? "projects"
                      : k === "assistant"
                        ? "assistants"
                        : k === "resource" && name !== "knowledge.link"
                          ? kind
                          : ""
                  ]?.filter(
                    (i) =>
                      (!values.project ||
                        k === "project" ||
                        i.target.project === values.project) &&
                      (!values.assistant ||
                        k !== "resource" ||
                        !i.target.assistant ||
                        values.assistant === i.target.assistant),
                  );
                  const required = !(
                    list || ["description", "instructions", "color"].includes(k)
                  );
                  const props = {
                    value: values[k] ?? "",
                    disabled: busy,
                    required,
                    onChange: (_: unknown, d: { value: string }) =>
                      change(k, d.value),
                  };
                  return (
                    <Field label={label} key={k} required={required}>
                      {options ? (
                        <Select {...props} aria-label={label}>
                          <option value="" />
                          {options.map((v) => (
                            <option key={v} value={v}>
                              {k === "enabled"
                                ? v === "true"
                                  ? t("Yes", "Sì")
                                  : t("No", "No")
                                : v}
                            </option>
                          ))}
                        </Select>
                      ) : k === "bundle" || k === "instructions" ? (
                        <Textarea {...props} />
                      ) : (
                        <>
                          <Input
                            {...props}
                            aria-label={label}
                            type={
                              k === "expectedRevision" || k === "offset"
                                ? "number"
                                : "text"
                            }
                            list={"peer-" + k}
                          />
                          <datalist id={"peer-" + k}>
                            {choices?.map((i) => (
                              <option value={i.result.id} key={i.result.id}>
                                {i.result.name}
                              </option>
                            ))}
                          </datalist>
                        </>
                      )}
                    </Field>
                  );
                })}
                <Checkbox
                  disabled={busy}
                  checked={confirmed}
                  onChange={(_, d) => confirm(d.checked === true)}
                  label={
                    effect
                      ? t(
                          "Approve this remote change or execution",
                          "Approva questa modifica o esecuzione remota",
                        )
                      : t(
                          "Approve this remote read",
                          "Approva questa lettura remota",
                        )
                  }
                />
                <Button
                  type="submit"
                  disabled={!confirmed || busy}
                  appearance="primary"
                >
                  {t("Send once", "Invia una volta")}
                </Button>
              </form>
            )}
          </>
        )}
        {busy && (
          <Button onClick={() => pending.current?.abort()}>
            {t("Cancel", "Annulla")}
          </Button>
        )}
        <span role="status">{status}</span>
        {result && (
          <div>
            {result.items?.map((i) => (
              <p key={JSON.stringify(i.target)}>
                {i.result.name} · {i.result.id} · {t("Revision", "Revisione")}{" "}
                {i.revision}
              </p>
            ))}
            {result.next != null && (
              <Button onClick={() => change("offset", String(result.next))}>
                {t("Select next page", "Seleziona pagina successiva")}
              </Button>
            )}
            <details open={!result.items}>
              <summary>{t("Response details", "Dettagli risposta")}</summary>
              <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                {JSON.stringify(result, null, 2)}
              </pre>
            </details>
          </div>
        )}
      </div>
    </details>
  );
}
