"use client";
import { useEffect, useRef, useState } from "react";
import { Button, Input, Switch } from "@fluentui/react-components";
import { AlertTriangle, Archive, History, Share2, Trash2 } from "lucide-react";
import { chatFailureMessage } from "@/lib/chat-failure";
import type { ChatOutcome, Assistant } from "@/lib/catalog";
import type { inspectRecovery } from "@/lib/local/execution-recovery";
import type { recallHistory } from "@/lib/local/historical-recall";
import type { SessionSnapshots } from "@/lib/local/session-snapshots";

type Review = NonNullable<ReturnType<typeof inspectRecovery>>;
type Summary = ReturnType<SessionSnapshots["inspect"]>;
type MatchList = ReturnType<typeof recallHistory>;
type Grants = { recipients: string[]; active: boolean };

async function request<T>(
  path: string,
  signal: AbortSignal,
  body?: object,
  method = body ? "POST" : "GET",
): Promise<T> {
  const response = await fetch(path, {
    method,
    signal,
    cache: "no-store",
    ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.status === 204 ? (undefined as T) : response.json();
}
export function outcomeLabel(state: string, uncertain: boolean, it: boolean) {
  if (uncertain) return it ? "Esito incerto" : "Outcome uncertain";
  switch (state) {
    case "completed":
      return it ? "Completata" : "Completed";
    case "running":
    case "reserved":
      return it ? "In corso" : "Running";
    case "stale":
      return it ? "In attesa di verifica" : "Awaiting verification";
    case "cancelled":
      return it ? "Annullata" : "Cancelled";
    case "interrupted":
      return it ? "Interrotta" : "Interrupted";
    case "failed":
      return it ? "Non riuscita" : "Failed";
    default:
      return it ? "Esito non verificato" : "Unverified outcome";
  }
}
function when(value: string, it: boolean) {
  return new Date(value).toLocaleString(it ? "it-IT" : "en-GB", { dateStyle: "medium", timeStyle: "short" });
}
export function Caution({ it }: { it: boolean }) {
  return (
    <p className="session-caution" role="alert">
      <AlertTriangle size={18} aria-hidden="true" />
      {it
        ? "L’operazione potrebbe aver avuto effetto. Verifica il risultato prima di ripeterla."
        : "The operation may have taken effect. Check the result before repeating it."}
    </p>
  );
}
type Result = {
  outcome?: ChatOutcome;
  uncertain?: boolean;
  recovery_state?: string;
  error?: string;
  unavailable?: boolean;
  missing_artifact?: boolean;
  execution_path?: string;
};

export function resultLabel(row: Result, it: boolean) {
  const state = row.uncertain ? "uncertain" : row.outcome;
  if (state === "cancelling") return it ? "Annullamento richiesto" : "Cancellation requested";
  if (state === "partial") return it ? "Parziale" : "Partial";
  if (state === "failed" && row.recovery_state === "cancelled") return outcomeLabel("cancelled", false, it);
  return outcomeLabel(state ?? "", state === "uncertain", it);
}

export function diagnostic(row: Result, it: boolean) {
  if (row.unavailable) return it ? "Contenuto non disponibile." : "Content unavailable.";
  if (row.missing_artifact) return it ? "Report non verificabile." : "Report could not be verified.";
  if (row.recovery_state === "cancelled")
    return row.outcome === "partial" ? outcomeLabel("cancelled", false, it) : "";
  if (row.recovery_state === "interrupted") return outcomeLabel("interrupted", false, it);
  const error = row.error ?? "";
  if (/^Approval (cancelled|expired|invalidated|rejected)\.|^Operation authorization changed\./.test(error))
    return chatFailureMessage(new Error(error), it).split(". ")[0] + ".";
  if (error === "Tool operation denied.") return it ? "Operazione negata." : error;
  if (error === "Execution cancelled.") return outcomeLabel("cancelled", false, it);
  if (error === "Execution interrupted.") return outcomeLabel("interrupted", false, it);
  const parts = error.split(" / ");
  return parts.length === 2 ? parts[it ? 1 : 0] : error;
}

export function ResultStatus({
  row,
  it,
  project,
  session,
  assistant,
  trace,
  step,
}: {
  row: Result;
  it: boolean;
  project: string;
  session?: string | null;
  assistant?: string;
  trace?: string;
  step?: number;
}) {
  const [inspect, setInspect] = useState(false);
  const uncertain = row.uncertain || row.outcome === "uncertain";
  const issue = uncertain || row.outcome === "partial" || row.outcome === "failed";
  const explanation = issue && !uncertain ? diagnostic(row, it) : "";
  return (
    <>
      <div
        className="execution-status"
        role={row.recovery_state === "cancelled" ? "alert" : "status"}
        aria-atomic="true"
        data-outcome={uncertain ? "uncertain" : row.outcome}
      >
        <span>{resultLabel(row, it)}</span>
        {step && (
          <strong>
            {it ? "Passaggio" : "Step"} {step}
          </strong>
        )}
        {row.execution_path?.startsWith("model") && (it ? "Testo del modello" : "Model text")}
      </div>
      {uncertain ? (
        <Caution it={it} />
      ) : (
        explanation && (
          <p className="muted small" role="alert">
            {explanation}
          </p>
        )
      )}
      {issue && session && (!assistant || trace) && (
        <details className="session-review" onToggle={(e) => setInspect(e.currentTarget.open)}>
          <summary>{it ? "Esamina risultato" : "Inspect result"}</summary>
          {inspect && (
            <RecoveryDetails
              project={project}
              session={session}
              assistant={assistant}
              it={it}
              trace={trace}
              inline
            />
          )}
        </details>
      )}
    </>
  );
}

export function RecoveryDetails({
  trace, inline,
  project,
  session,
  assistant,
  it,
}: {
  trace?: string; inline?: boolean;
  project: string;
  session: string;
  assistant?: string;
  it: boolean;
}) {
  const [view, setView] = useState<Review>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setView(undefined);
    setFailed(false);
    const params = new URLSearchParams({ session, ...(assistant ? { assistant } : {}) });
    request<Review>("/api/projects/" + project + "/recovery?" + params, controller.signal)
      .then(setView)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [project, session, assistant]);
  if (failed) return <p role="alert">{it ? "Esiti non verificabili." : "Outcomes could not be verified."}</p>;
  if (!view) return <p role="status">{it ? "Verifica in corso…" : "Checking outcomes…"}</p>;
  const executions = trace ? view.executions.filter(run => "trace" in run && run.trace === trace) : view.executions;
  return (
    <div className="session-review">
      {!executions.length && <p>{it ? "Nessun riferimento disponibile." : "No reference available."}</p>}
      {executions.map((run, i) => (
        <div className="session-outcome" key={i}>
          <strong>{inline && (it ? "Traccia · " : "Trace · ")}{outcomeLabel(run.state, run.uncertain, it)}</strong>
          {"updated" in run && <small>{when(run.updated, it)}</small>}
          {run.state === "stale" && (
            <p>
              {it
                ? "L’esecuzione non risulta più attiva. L’esito deve ancora essere verificato."
                : "SIAAS can no longer confirm this execution is active. Its outcome is unverified."}
            </p>
          )}
          {!inline && run.uncertain && <Caution it={it} />}
          {run.recoverable && (
            <p>
              {it
                ? "Puoi continuare la chat. Nessuna operazione verrà ripetuta."
                : "You can continue the chat. No operation will be repeated."}
            </p>
          )}
          {run.tools.map((tool) => (
            <p key={tool.started}>
              {tool.operation === "mcp_call"
                ? it
                  ? "Strumento MCP"
                  : "MCP tool"
                : tool.operation === "create_report"
                  ? it
                    ? "Creazione report"
                    : "Report creation"
                  : it
                    ? "Lettura locale"
                    : "Local read"}{" "}
              · {outcomeLabel(tool.status, tool.status === "uncertain", it)}
            </p>
          ))}
          {"children" in run &&
            run.children.map((step, n) => (
              <p key={step.trace}>
                {it ? "Passaggio" : "Step"} {n + 1} ·{" "}
                {outcomeLabel(
                  step.state,
                  run.tools.some((t) => t.trace === step.trace && t.status === "uncertain"),
                  it,
                )}
              </p>
            ))}
          {"trace" in run && (
            <details>
              <summary>{it ? "Riferimenti" : "References"}</summary>
              <code>{run.trace}</code>
              {run.tools.map((tool) => (
                <code key={tool.started}>{tool.finished ?? tool.started}</code>
              ))}
            </details>
          )}
        </div>
      ))}
      {view.truncated && (
        <p>{it ? "Solo le ultime 16 esecuzioni." : "Only the latest 16 executions are shown."}</p>
      )}
    </div>
  );
}
export function SessionDetails({
  assistant,
  peers,
  session,
  it,
  onDelete,
}: {
  assistant: Assistant;
  peers: Assistant[];
  session: string;
  it: boolean;
  onDelete: () => void;
}) {
  const t = (en: string, italian: string) => (it ? italian : en);
  const lifetime = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const [grants, setGrants] = useState<Grants>();
  const [evidence, setEvidence] = useState<Summary>();
  const [results, setResults] = useState<MatchList>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [remove, setRemove] = useState(false);
  const [query, setQuery] = useState("");
  const project = assistant.project_id;
  const base = "/api/projects/" + project;
  const scope = { assistant: assistant.id, session };
  const memory = "/api/conversations/" + session + "/memory";
  const meta = memory + "?" + new URLSearchParams({ assistant: assistant.id, project });
  const peersHere = peers.filter((a) => a.project_id === project && a.id !== assistant.id);
  useEffect(() => {
    const cancel = new AbortController();
    lifetime.current = cancel;
    const clear = () => {
      ++generation.current;
      setResults(undefined);
    };
    const refresh = () => {
      setGrants(undefined);
      request<Grants>(meta, cancel.signal)
        .then((data) => {
          if (!cancel.signal.aborted) setGrants(data);
        })
        .catch(() => {
          if (!cancel.signal.aborted) setError(it ? "Dati non disponibili." : "Details unavailable.");
        });
    };
    window.addEventListener("focus", refresh);
    window.addEventListener("blur", clear);
    request<Grants>(meta, cancel.signal)
      .then((data) => {
        if (cancel.signal.aborted) return;
        setGrants(data);
        // Refresh only the bounded derived view. Recovery itself is read-only.
        return request<Summary>(
          base +
            "/trace/session" +
            (data.active ? "?" + new URLSearchParams({ assistant: assistant.id, session }) : ""),
          cancel.signal,
          data.active ? undefined : { assistant: assistant.id, session },
        ).then(setEvidence);
      })
      .catch(() => {
        if (!cancel.signal.aborted) setError(it ? "Dati non disponibili." : "Details unavailable.");
      });
    return () => {
      cancel.abort();
      ++generation.current;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("blur", clear);
    };
  }, [base, meta, assistant.id, session, it]);
  async function act(work: () => Promise<void>) {
    if (busy || !lifetime.current || lifetime.current.signal.aborted) return;
    setError("");
    setBusy(true);
    try {
      await work();
    } catch (e) {
      setError(
        (e as Error).message === "413"
          ? t(
              "Too large for a text backup. Nothing was exported.",
              "Troppo grande per una copia di testo. Nessun dato esportato.",
            )
          : t(
              "Could not verify this change. Reopen the conversation to check.",
              "Modifica non verificata. Riapri la conversazione per controllare.",
            ),
      );
    } finally {
      setBusy(false);
    }
  }
  async function share(recipient: string, enabled: boolean) {
    await request(
      base + "/recall",
      lifetime.current!.signal,
      { ...scope, recipient, confirmed: true },
      enabled ? "PUT" : "DELETE",
    );
    setGrants(undefined);
    setGrants(await request<Grants>(meta, lifetime.current!.signal));
    setResults(undefined);
  }
  async function backup() {
    const data = await request(memory, lifetime.current!.signal, {
      project,
      assistant: assistant.id,
      confirmed: true,
    });
    lifetime.current!.signal.throwIfAborted();
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "conversation-" + session + ".json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const summary = evidence?.snapshot;
  return (
    <div className="session-details">
      {error && <p role="alert">{error}</p>}
      <section>
        <h3>
          <History size={18} />
          {t("Original conversation", "Conversazione originale")}
        </h3>
        <p>
          {t(
            "Messages stay on this device until you delete them. Compaction keeps the originals.",
            "I messaggi restano sul dispositivo fino all’eliminazione. La sintesi conserva gli originali.",
          )}
        </p>
        {evidence && (
          <details>
            <summary>{t("Compacted context", "Contesto sintetizzato")}</summary>
            {summary ? (
              <>
                <p>
                  {t("Derived from events", "Derivato dagli eventi")} {summary.source_sequence_start}–
                  {summary.source_sequence_end} · {when(summary.created_at, it)}
                </p>
                <p>
                  {summary.summary.count} {t("events summarized", "eventi sintetizzati")} ·{" "}
                  {evidence.context.data.originals.length} {t("recent events", "eventi recenti")}
                </p>
              </>
            ) : (
              <p>
                {t(
                  "No validated summary. Only eligible recent messages can be used.",
                  "Nessuna sintesi verificata. Sono disponibili solo i messaggi recenti idonei.",
                )}
              </p>
            )}
            {evidence.context.truncated && (
              <p>
                {t("Some history is omitted from context.", "Parte della cronologia è esclusa dal contesto.")}
              </p>
            )}
            <details>
              <summary>{t("Recent original events", "Eventi originali recenti")}</summary>
              {evidence.context.data.originals.map((e) => (
                <p key={e.id}>
                  #{e.sequence} · {when(e.created_at, it)} · <code>{e.kind}</code>
                </p>
              ))}
            </details>
          </details>
        )}
        <details>
          <summary>{t("Execution outcomes", "Esiti delle esecuzioni")}</summary>
          <RecoveryDetails project={project} session={session} assistant={assistant.id} it={it} />
        </details>
      </section>
      {peersHere.length > 0 && (
        <section>
          <h3>
            <Share2 size={18} />
            {t("Share within this project", "Condividi nel progetto")}
          </h3>
          <p>
            {t(
              "Allow selected assistants to recall eligible excerpts from this chat. New messages end sharing.",
              "Consenti agli assistenti selezionati di ricordare estratti idonei di questa chat. I nuovi messaggi interrompono la condivisione.",
            )}
          </p>
          {peersHere.map((peer) => {
            const enabled = !!grants?.recipients.includes(peer.id);
            return (
              <Switch
                key={peer.id}
                checked={enabled}
                disabled={!grants || busy || (!enabled && grants.active)}
                label={peer.name}
                labelPosition="before"
                onChange={(_, v) => void act(() => share(peer.id, v.checked))}
              />
            );
          })}
        </section>
      )}
      {assistant.recall_enabled && (
        <details
          onToggle={(e) => {
            if (!e.currentTarget.open) {
              ++generation.current;
              setResults(undefined);
            }
          }}
        >
          <summary>{t("Search past chats", "Cerca nelle chat precedenti")}</summary>
          <form
            className="session-search"
            onSubmit={(e) => {
              e.preventDefault();
              setResults(undefined);
              const current = ++generation.current;
              void act(async () => {
                const matches = await request<MatchList>(base + "/recall", lifetime.current!.signal, {
                  ...scope,
                  query,
                });
                if (current === generation.current && document.visibilityState === "visible")
                  setResults(matches);
              });
            }}
          >
            <Input
              aria-label={t("Search past chats", "Cerca nelle chat precedenti")}
              placeholder={t("Topic or phrase", "Argomento o frase")}
              maxLength={256}
              value={query}
              onChange={(_, v) => {
                setResults(undefined);
                ++generation.current;
                setQuery(v.value);
              }}
            />
            <Button type="submit" disabled={!query.trim() || busy}>
              {t("Search", "Cerca")}
            </Button>
          </form>
          {results && (
            <div role="status">
              <p>
                {t(
                  "Unverified excerpts from earlier messages, separate from Knowledge.",
                  "Estratti non verificati da messaggi precedenti, separati dalle fonti.",
                )}
              </p>
              {!results.matches.length && <p>{t("No eligible matches.", "Nessun risultato idoneo.")}</p>}
              {results.matches.map((m) => (
                <blockquote key={m.event}>
                  {m.text}
                  <footer>
                    {m.shared ? t("Shared", "Condiviso") : t("Private", "Privato")} · {when(m.at, it)} ·{" "}
                    {m.source === "snapshot" ? t("Summary", "Sintesi") : t("Original", "Originale")} #
                    {m.sequence}
                  </footer>
                </blockquote>
              ))}
              {(results.incomplete || results.truncated) && (
                <p>{t("Partial results", "Risultati parziali")}</p>
              )}
            </div>
          )}
        </details>
      )}
      <section>
        <h3>
          <Archive size={18} />
          {t("Keep or delete", "Conserva o elimina")}
        </h3>
        <p>
          {t(
            "A text backup may contain private messages. It excludes files, permissions and tool records.",
            "La copia di testo può contenere messaggi privati. Esclude file, autorizzazioni e registri degli strumenti.",
          )}
        </p>
        <div className="session-actions">
          <Button disabled={!grants || busy || grants.active} onClick={() => void act(backup)}>
            {t("Save text backup", "Salva copia di testo")}
          </Button>
          <Button
            icon={<Trash2 size={16} />}
            disabled={!grants || busy || grants.active}
            onClick={() => setRemove(true)}
          >
            {t("Delete chat", "Elimina chat")}
          </Button>
        </div>
        {remove && (
          <div role="alert">
            <p>
              {t(
                "Permanently remove this chat, its execution history, summary and sharing permissions? Saved backups stay on disk.",
                "Eliminare definitivamente la chat, gli eventi, la sintesi e le condivisioni? Le copie salvate restano sul disco.",
              )}
            </p>
            <div className="session-actions">
              <Button disabled={busy} onClick={() => setRemove(false)}>
                {t("Cancel", "Annulla")}
              </Button>
              <Button
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    await request(
                      memory,
                      lifetime.current!.signal,
                      { project, assistant: assistant.id, confirmed: true },
                      "DELETE",
                    );
                    onDelete();
                  })
                }
              >
                {t("Delete permanently", "Elimina definitivamente")}
              </Button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
