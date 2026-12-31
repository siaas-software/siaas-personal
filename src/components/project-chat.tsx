"use client";
import { Select } from "@fluentui/react-components";
import { Switch } from "@fluentui/react-components";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Assistant, ChatOutcome, Project, Source } from "@/lib/catalog";
import type { ProjectOrchestrationConfig } from "@/lib/project-orchestration";
import { ChatMarkdown } from "./chat-markdown";
import { ApprovalRequests } from "./project-security";
import { ChatToolbar } from "./execution-controls";
import { useInterfaceLanguage } from "./interface-language";
import { ResultStatus, resultLabel, diagnostic } from "./session-details";
import { ChatComposer } from "./chat-composer";

type Run = {
  id: string;
  question: string;
  status: "running" | "complete" | "error";
  result: string | null;
  outcome?: ChatOutcome;
  cancel_requested?: boolean;
  uncertain?: boolean;
  recovery_state?: string;
  error?: string;
  steps: {
    assistant_id: string;
    outcome?: ChatOutcome;
    unavailable?: boolean;
    missing_artifact?: boolean;
    error?: string;
    status: string;
    text: string;
    execution_path?: string;
    sources?: Source[];
    artifacts?: { id: string; title: string; content: string }[];
  }[];
  created_at: string;
};

const defaults: ProjectOrchestrationConfig = {
  enabled: false,
  instructions: "",
  assistant_ids: [],
  max_steps: 4,
  share_results: false,
};

class Rejected extends Error {}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init,
    headers: { "Content-Type": "application/json", ...init?.headers },
  });
  const data = await response.json();
  if (!response.ok && response.status < 500) throw new Rejected(data.error);
  if (!response.ok) throw new Error(data.error ?? "Operazione non riuscita.");
  return data as T;
}

/**
 * A dedicated project-level chat. All delegated results and traces are stored
 * as project runs, never in the assistants' personal conversation histories.
 */
export function ProjectChat({
  project,
  desktop = false,
  assistants,
  onSaved,
}: {
  project: Project;
  desktop?: boolean;
  assistants: Assistant[];
  onSaved: (project: Project) => void;
}) {
  const [config, setConfig] = useState<ProjectOrchestrationConfig>(
    project.orchestration ?? defaults,
  );
  const [runs, setRuns] = useState<Run[]>([]);
  const it = useInterfaceLanguage();
  const [selectedAction, setSelectedAction] = useState("");
  const [question, setQuestion] = useState("");
  const [sending, setSending] = useState(false);
  const current = runs.find(
    (run) => run.outcome === "running" || run.outcome === "cancelling",
  );
  const activeId = current?.id;
  const busy = sending || !!activeId;
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const [showSettings, setShowSettings] = useState(false);
  const [unresolved, setUnresolved] = useState("");
  const admission = useRef(false);
  const mounted = useRef(true);
  const path = `/api/projects/${encodeURIComponent(project.id)}/runs`;

  useEffect(() => {
    setConfig(project.orchestration ?? defaults);
  }, [project.id, project.orchestration]);
  useEffect(() => {
    let active = true;
    mounted.current = true;
    void request<Run[]>(path)
      .then((items) => {
        if (active && !admission.current) setRuns(items);
      })
      .catch((error) => {
        if (active) setFailure((error as Error).message);
      });
    return () => {
      active = false;
      mounted.current = false;
    };
  }, [path]);

  // One bounded, non-overlapping refresh for the active run only.
  useEffect(() => {
    if (!activeId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const [item] = await request<Run[]>(path + "?run=" + activeId, {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        setRuns((prev) =>
          item
            ? prev.map((r) =>
                r.id !== activeId
                  ? r
                  : r.cancel_requested && item.outcome === "running"
                    ? { ...item, cancel_requested: true, outcome: "cancelling" }
                    : item,
              )
            : prev.filter((r) => r.id !== activeId),
        );
        if (item?.outcome !== "running" && item?.outcome !== "cancelling")
          return;
      } catch (error) {
        if (controller.signal.aborted) return;
        setFailure((error as Error).message);
      }
      timer = setTimeout(refresh, 500);
    }
    timer = setTimeout(refresh, 300);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [activeId, path]);

  async function saveConfig() {
    setSaving(true);
    setFailure("");
    try {
      const result = await request<Project>(
        `/api/projects/${encodeURIComponent(project.id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ name: project.name, orchestration: config }),
        },
      );
      onSaved(result);
      setShowSettings(false);
    } catch (error) {
      setFailure((error as Error).message);
    } finally {
      setSaving(false);
    }
  }

  // A lost admission response must never turn Enter into a new submission.
  async function inspectAdmission(id: string) {
    const rows = await request<Run[]>(path + "?request=" + encodeURIComponent(id)).catch(() => []);
    const found = rows[0];
    if (!mounted.current || !found) return;
    setRuns(prev => [found,...prev.filter(row => row.id !== found.id)].slice(0,50));
    setUnresolved("");
  }

  async function runTask(event: FormEvent) {
    event.preventDefault();
    if (
      unresolved ||
      admission.current ||
      busy ||
      !question.trim() ||
      !project.orchestration?.enabled
    )
      return;
    const requestId = crypto.randomUUID();
    admission.current = true;
    setSending(true);
    setFailure("");
    try {
      const run = await request<Run>(path, {
        method: "POST",
        body: JSON.stringify({
          request_id: requestId,
          question: question.trim(),
          action_id: selectedAction || undefined,
          language: it ? "it" : "en",
        }),
      });
      if (!mounted.current) return;
      setQuestion("");
      setRuns(
        (prev) =>
          [
            { ...run, outcome: "running" },
            ...prev.filter((r) => r.id !== run.id),
          ].slice(0, 50) as Run[],
      );
    } catch (error) {
      if (!mounted.current) return;
      if (error instanceof Rejected) setFailure(error.message);
      else {
        setQuestion("");
        setUnresolved(requestId);
        await inspectAdmission(requestId);
      }
    } finally {
      admission.current = false;
      if (mounted.current) setSending(false);
    }
  }

  async function cancelTask() {
    if (!activeId || current?.cancel_requested) return;
    try {
      await request(path, {
        method: "DELETE",
        body: JSON.stringify({ run_id: activeId }),
      });
      if (mounted.current)
        setRuns((prev) =>
          prev.map((r) =>
            r.id === activeId && r.outcome === "running"
              ? { ...r, cancel_requested: true, outcome: "cancelling" }
              : r,
          ),
        );
    } catch (error) {
      setFailure((error as Error).message);
    }
  }

  return (
    <section
      className="panel"
      aria-label={it ? "Chat di progetto" : "Project chat"}
      style={{ marginBottom: 24 }}
    >
      <div
        className="section-toolbar"
        style={{ gap: 12, alignItems: "center" }}
      >
        <div>
          <h2>{it ? "Chat del progetto" : "Project chat"}</h2>
          <p className="muted small">
            {it
              ? "Coordina gli assistenti selezionati. Le loro chat individuali restano separate."
              : "Run the selected assistants in order."}
          </p>
        </div>
        <button
          type="button"
          className="button compact"
          aria-expanded={showSettings}
          onClick={() => setShowSettings((value) => !value)}
        >
          {it ? "Configura orchestratore" : "Configure orchestration"}
        </button>
      </div>
      {showSettings && (
        <div className="panel" style={{ marginTop: 12, padding: 16 }}>
          <Switch
            label={
              it
                ? "Abilita orchestrazione nel progetto"
                : "Enable project orchestration"
            }
            checked={config.enabled}
            onChange={(_, data) =>
              setConfig((v) => ({ ...v, enabled: data.checked }))
            }
          />
          <p className="muted small">
            {it
              ? "Modalità iniziale: esecuzione sequenziale nell'ordine selezionato, senza pianificatore LLM di progetto."
              : "Assistants run sequentially in selection order."}
          </p>
          <fieldset style={{ marginTop: 10 }}>
            <legend>
              {it
                ? "Assistenti autorizzati (ordine di selezione)"
                : "Authorized assistants (selection order)"}
            </legend>
            {assistants.map((assistant) => (
              <label
                key={assistant.id}
                style={{ display: "block", margin: "8px 0" }}
              >
                <input
                  type="checkbox"
                  checked={config.assistant_ids.includes(assistant.id)}
                  onChange={(event) =>
                    setConfig((value) => ({
                      ...value,
                      assistant_ids: event.target.checked
                        ? [...value.assistant_ids, assistant.id]
                        : value.assistant_ids.filter(
                            (id) => id !== assistant.id,
                          ),
                    }))
                  }
                />{" "}
                {assistant.name}
              </label>
            ))}
            {!assistants.length && (
              <p className="muted">
                {it
                  ? "Crea prima un assistente nel progetto."
                  : "Create an assistant in this project first."}
              </p>
            )}
          </fieldset>
          <label style={{ display: "block", marginTop: 12 }}>
            {it
              ? "Istruzioni dell'orchestratore (preferenze per gli assistenti; non concedono permessi)"
              : "Coordinator preferences"}
            <textarea
              aria-label={
                it ? "Istruzioni dell'orchestratore" : "Coordinator preferences"
              }
              value={config.instructions}
              rows={3}
              maxLength={4000}
              onChange={(event) =>
                setConfig((value) => ({
                  ...value,
                  instructions: event.target.value,
                }))
              }
              style={{ width: "100%" }}
            />
          </label>
          <label style={{ display: "block", marginTop: 12 }}>
            {it ? "Massimo passaggi" : "Maximum steps"}{" "}
            <Select
              aria-label={it ? "Massimo passaggi" : "Maximum steps"}
              value={config.max_steps}
              onChange={(event) =>
                setConfig((value) => ({
                  ...value,
                  max_steps: Number(event.target.value),
                }))
              }
            >
              {Array.from({ length: 8 }, (_, index) => index + 1).map(
                (value) => (
                  <option key={value} value={value}>
                    {value}
                  </option>
                ),
              )}
            </Select>
          </label>
          <Switch
            label={
              it
                ? "Consenti il passaggio dei risultati testuali tra assistenti selezionati"
                : "Share text results between selected assistants"
            }
            checked={config.share_results}
            onChange={(_, data) =>
              setConfig((v) => ({ ...v, share_results: data.checked }))
            }
          />
          <p className="muted small">
            {it
              ? "La condivisione non autorizza ad accedere direttamente ai file o alle URL degli altri assistenti."
              : "Each assistant uses its own authorized sources."}
          </p>
          <button
            type="button"
            className="button primary"
            onClick={() => void saveConfig()}
            disabled={saving || busy}
          >
            {saving
              ? it
                ? "Salvataggio…"
                : "Saving…"
              : it
                ? "Salva configurazione"
                : "Save configuration"}
          </button>
        </div>
      )}
      {unresolved && (
        <div role="alert">
          <p>{it ? "Esito incerto. La richiesta potrebbe essere stata accettata. Verifica prima di ripeterla."
            : "Outcome uncertain. The request may have been accepted. Check before repeating it."}</p>
          <button className="button compact" onClick={()=>void inspectAdmission(unresolved)}>
            {it ? "Esamina risultato" : "Inspect result"}
          </button>
        </div>
      )}
      {failure && (
        <p role="alert" style={{ marginTop: 12 }}>
          {failure}
        </p>
      )}
      {project.orchestration?.enabled ? (
        <>
          <div style={{ marginTop: 16 }}>
            {runs.length === 0 ? (
              <p className="muted">
                {it
                  ? "Nessuna esecuzione. Invia una richiesta al progetto."
                  : "Send a request to start a project run."}
              </p>
            ) : (
              runs.map((run) => (
                <article
                  className="panel"
                  key={run.id}
                  style={{ marginBottom: 10, padding: 12 }}
                >
                  <p>
                    <strong>{it ? "Richiesta:" : "Request"}</strong>{" "}
                    {run.question}
                  </p>
                  <ResultStatus
                    row={{
                      ...run,
                      execution_path:
                        run.outcome === "completed"
                          ? run.steps.at(-1)?.execution_path
                          : undefined,
                    }}
                    project={project.id}
                    session={run.id}
                    it={it}
                    step={
                      run.steps.findIndex(
                        (s) =>
                          s.outcome === "failed" ||
                          s.outcome === "uncertain" ||
                          s.outcome === "partial",
                      ) + 1 || undefined
                    }
                  />
                  <p className="muted small">
                    {new Date(run.created_at).toLocaleString(
                      it ? "it-IT" : "en-GB",
                    )}
                  </p>
                  <details>
                    <summary>
                      {it ? "Passaggi degli assistenti" : "Assistant steps"} (
                      {run.steps?.length ?? 0})
                    </summary>
                    {(run.steps ?? []).map((step, index) => (
                      <div key={index} style={{ marginTop: 8 }}>
                        <strong>
                          {assistants.find((a) => a.id === step.assistant_id)
                            ?.name ??
                            (it
                              ? "Assistente non disponibile"
                              : "Assistant unavailable")}
                        </strong>
                        <p className="muted small">
                          {it ? "Passaggio" : "Step"} {index + 1} ·{" "}
                          {resultLabel(step, it)}
                          {step.execution_path?.startsWith("model") &&
                            (it ? " · Testo del modello" : " · Model text")}
                        </p>
                        {step.unavailable && (
                          <p>
                            {it
                              ? "Contenuto non disponibile."
                              : "Content unavailable."}
                          </p>
                        )}
                        {step.missing_artifact && (
                          <p>
                            {it
                              ? "Report non verificabile."
                              : "Report could not be verified."}
                          </p>
                        )}
                        {step.error &&
                          step.error !== run.error &&
                          !step.unavailable &&
                          !step.missing_artifact && (
                            <p className="muted small">
                              {diagnostic(step, it)}
                            </p>
                          )}
                        <div className="message-text">
                          {step.outcome !== "completed" ? (
                            step.text &&
                            step.text !== step.error && (
                              <details>
                                <summary>
                                  {it
                                    ? "Testo non verificato"
                                    : "Unverified text"}
                                </summary>
                                {step.text}
                              </details>
                            )
                          ) : (
                            <ChatMarkdown
                              content={step.text}
                              attachmentOwner={
                                step.execution_path === "media" ||
                                step.execution_path === "native-action"
                                  ? step.assistant_id
                                  : undefined
                              }
                            />
                          )}
                        </div>
                        {!!step.sources?.length && (
                          <details className="sources">
                            <summary>
                              {it ? "Fonti" : "Sources"} ({step.sources.length})
                            </summary>
                            {step.sources.map((source, sourceIndex) => (
                              <div key={sourceIndex}>
                                <strong>
                                  [{sourceIndex + 1}] {source.title}
                                </strong>
                                {source.fetched_at && (
                                  <p className="muted small">
                                    {it ? "Acquisita:" : "Acquired:"}{" "}
                                    {source.fetched_at}
                                  </p>
                                )}
                                <blockquote>{source.content}</blockquote>
                              </div>
                            ))}
                          </details>
                        )}
                      </div>
                    ))}
                  </details>
                  {run.steps.map((step, index) =>
                    step.artifacts?.length ? (
                      <div
                        key={index}
                        className="sources"
                        aria-label={
                          it ? "Report verificati" : "Verified reports"
                        }
                      >
                        {step.artifacts.map((artifact) => (
                          <a
                            key={artifact.id}
                            className="button compact"
                            href={
                              path +
                              "/" +
                              encodeURIComponent(run.id) +
                              "/artifacts/" +
                              encodeURIComponent(artifact.id)
                            }
                          >
                            {it ? "Passaggio" : "Step"} {index + 1} ·{" "}
                            {artifact.title} · Markdown
                          </a>
                        ))}
                      </div>
                    ) : null,
                  )}
                  {run.outcome === "completed" &&
                    !run.uncertain &&
                    run.result && (
                      <div
                        className="message-text"
                        aria-label={it ? "Risultato finale" : "Final result"}
                      >
                        <ChatMarkdown content={run.result} />
                      </div>
                    )}
                </article>
              ))
            )}
          </div>
          <label>
            {it ? "Action facoltativa" : "Optional Action"}
            <Select
              aria-label={it ? "Action facoltativa" : "Optional Action"}
              value={selectedAction}
              disabled={busy}
              onChange={(event) => setSelectedAction(event.target.value)}
            >
              <option value="">
                {it ? "Richiesta normale" : "Normal request"}
              </option>
              <option value="builtin:list-sources">
                {it ? "Elenca fonti" : "List sources"}
              </option>
            </Select>
          </label>
          {desktop && (
            <ApprovalRequests
              projectId={project.id}
              assistants={assistants}
              italian={it}
            />
          )}
          <ChatComposer
            id="project-chat-input"
            label={it ? "Richiesta al progetto" : "Project request"}
            value={question}
            onChange={value => {
              if (value.trim()) setUnresolved("");
              setQuestion(value);
            }}
            onSubmit={runTask}
            busy={busy}
            disabled={!project.orchestration?.enabled}
            placeholder={
              it
                ? "Chiedi agli assistenti di collaborare..."
                : "Ask the selected assistants…"
            }
            busyLabel={it ? "Esecuzione in corso…" : "Execution in progress…"}
            cancelLabel={it ? "Annulla" : "Cancel"}
            onCancel={
              activeId && !current?.cancel_requested
                ? () => void cancelTask()
                : undefined
            }
          />
          <ChatToolbar
            project
            assistants={project.orchestration.assistant_ids.flatMap((id) =>
              assistants.filter((a) => a.id === id),
            )}
          />
          <p className="chat-disclaimer">
            {it
              ? "L’assistente può sbagliare. Verifica le risposte."
              : "The assistant can make mistakes. Please verify its responses."}
          </p>
        </>
      ) : (
        <p className="muted" style={{ marginTop: 12 }}>
          {it
            ? "Orchestrazione disattivata. Le chat dei singoli assistenti continuano a funzionare."
            : "Enable orchestration to send a project request."}
        </p>
      )}
    </section>
  );
}
