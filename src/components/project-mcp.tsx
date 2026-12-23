"use client";
import { PersonalOperations } from "./personal-operations";
import { Select } from "@fluentui/react-components";
import { Button, Checkbox } from "@fluentui/react-components";
import { AdvancedDisclosure, CapabilitySwitch } from "./settings-controls";
import { useEffect, useState } from "react";
import type { Assistant } from "@/lib/catalog";

type Server = {
  id: string;
  name: string;
  status: string;
  config: { transport: string; endpoint?: string; executable?: string };
  tools: {
    name: string;
    description?: string;
    digest: string;
    capability: string;
    inputSchema: object;
  }[];
};

export function ProjectMcp({
  projectId,
  assistants,
  italian,
}: {
  projectId: string;
  assistants: Assistant[];
  italian: boolean;
}) {
  const url = "/api/projects/" + projectId + "/mcp";
  const [assistant, setAssistant] = useState(""),
    [servers, setServers] = useState<Server[]>([]),
    [requested, setRequested] = useState<
      { server: string; tool: string; digest: string; matched: boolean }[]
    >([]),
    [assigned, setAssigned] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [loadedFor, setLoadedFor] = useState<string>();
  const [mode, setMode] = useState("http"),
    [refresh, setRefresh] = useState(0),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  const t = (en: string, it: string) => (italian ? it : en);
  useEffect(() => {
    const c = new AbortController();
    setLoading(true);
    fetch(url + (assistant ? "?assistant=" + assistant : ""), {
      signal: c.signal,
      cache: "no-store",
    })
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const data = await r.json();
        if (!c.signal.aborted) {
          setServers(data.servers);
          setRequested(data.requested);
          setAssigned(data.assignments ?? {});
          setLoadedFor(assistant);
        }
      })
      .catch(() => {
        if (!c.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!c.signal.aborted) setLoading(false);
      });
    return () => c.abort();
  }, [url, assistant, refresh]);
  async function apply(body: object) {
    setBusy(true);
    setFailed(false);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error();
    } catch {
      setFailed(true);
    } finally {
      setLoadedFor(undefined);
      setLoading(true);
      setBusy(false);
      setRefresh((n) => n + 1);
    }
  }
  return (
    <fieldset className="ds-project-settings" disabled={busy}>
      <legend>{t("MCP connections", "Connessioni MCP")}</legend>
      <PersonalOperations
        key={projectId}
        project={projectId}
        italian={italian}
      />
      <AdvancedDisclosure title={t("Add connection", "Aggiungi connessione")}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            void apply({
              op: "save",
              name: data.get("name"),
              config:
                mode === "http"
                  ? {
                      transport: mode,
                      endpoint: data.get("endpoint"),
                      allowLoopback: data.has("loopback"),
                    }
                  : {
                      transport: mode,
                      executable: data.get("executable"),
                      sha256: data.get("sha256"),
                    },
            });
          }}
        >
          <label>
            {t("Connection name", "Nome connessione")}
            <input
              name="name"
              required
              pattern="[A-Za-z][A-Za-z0-9 _\-]{0,79}"
              maxLength={80}
            />
          </label>
          <label>
            {t("Transport", "Trasporto")}
            <Select value={mode} onChange={(e) => setMode(e.target.value)}>
              <option value="http">Streamable HTTP</option>
              <option value="stdio">stdio</option>
            </Select>
          </label>
          {mode === "http" ? (
            <>
              <label>
                Endpoint
                <input name="endpoint" type="url" required />
              </label>
              <Checkbox
                name="loopback"
                label={t(
                  "Allow this local 127.0.0.1 endpoint",
                  "Autorizza questo endpoint locale 127.0.0.1",
                )}
              />
            </>
          ) : (
            <>
              <label>
                {t(
                  "Standalone executable path",
                  "Percorso eseguibile autonomo",
                )}
                <input name="executable" required />
              </label>
              <label>
                SHA-256
                <input name="sha256" pattern="[0-9a-f]{64}" required />
              </label>
            </>
          )}
          <Button appearance="primary" type="submit">
            {t("Save connection", "Salva connessione")}
          </Button>
        </form>
      </AdvancedDisclosure>
      <label>
        {t("Assign tools to assistant", "Assegna strumenti all’assistente")}
        <Select
          value={assistant}
          onChange={(e) => {
            setLoading(true);
            setAssigned({});
            setAssistant(e.target.value);
          }}
        >
          <option value="">
            {t("Select assistant", "Seleziona assistente")}
          </option>
          {assistants.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
      </label>
      {requested.length > 0 && (
        <section>
          <h4>
            {t("Template tool requests", "Strumenti richiesti dal template")}
          </h4>
          <ul>
            {requested.map((r, i) => (
              <li key={i}>
                {r.server} / {r.tool} ·{" "}
                {r.matched
                  ? t("Local tool matches", "Strumento locale corrispondente")
                  : t("Unresolved", "Da risolvere")}
              </li>
            ))}
          </ul>
        </section>
      )}
      {servers.map((s) => (
        <section className="ds-entry" key={s.id}>
          <h4>{s.name}</h4>
          <p>
            {s.config.endpoint ?? s.config.executable} · {s.status}
          </p>
          {s.status === "disconnected" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const bearer =
                  new FormData(e.currentTarget).get("bearer") || undefined;
                e.currentTarget.reset();
                void apply({ op: "connect", id: s.id, bearer });
              }}
            >
              {s.config.endpoint?.startsWith("https:") && (
                <label>
                  {t(
                    "Bearer token for this session (optional)",
                    "Token bearer per questa sessione (opzionale)",
                  )}
                  <input type="password" name="bearer" autoComplete="off" />
                </label>
              )}
              <button>
                {t("Connect and discover tools", "Connetti e cerca strumenti")}
              </button>
            </form>
          ) : (
            <button
              type="button"
              onClick={() => void apply({ op: "disconnect", id: s.id })}
            >
              {t("Disconnect", "Disconnetti")}
            </button>
          )}
          <button
            type="button"
            onClick={() => void apply({ op: "remove", id: s.id })}
          >
            {t("Remove connection", "Rimuovi connessione")}
          </button>
          {s.tools.map((tool) => (
            <details open key={tool.name}>
              <summary>{tool.name}</summary>
              <p>{tool.description}</p>
              <details open>
                <summary>
                  {t("Schema and chat command", "Schema e comando chat")}
                </summary>
                <pre>{JSON.stringify(tool.inputSchema, null, 2)}</pre>
                <code>{tool.capability}</code>
                <p>
                  <code>{`/mcp ${s.id} ${tool.name} {}`}</code>
                </p>
              </details>
              <CapabilitySwitch
                label={t(
                  "Available to selected assistant",
                  "Disponibile per l’assistente selezionato",
                )}
                hint={
                  assistant
                    ? t(
                        "Changes apply immediately.",
                        "Le modifiche sono immediate.",
                      )
                    : t(
                        "Select an assistant to assign this tool.",
                        "Seleziona un assistente per assegnare lo strumento.",
                      )
                }
                disabled={
                  !assistant || busy || loading || loadedFor !== assistant
                }
                checked={assigned[tool.capability] === tool.digest}
                onChange={(checked) =>
                  void apply({
                    op: "assign",
                    id: s.id,
                    assistant,
                    name: tool.name,
                    digest: tool.digest,
                    enabled: checked,
                  })
                }
              />
            </details>
          ))}
        </section>
      ))}
      {failed && (
        <p role="alert">
          {t(
            "Check the connection, tool schema and current assignments.",
            "Verifica connessione, schema dello strumento e assegnazioni correnti.",
          )}
        </p>
      )}
    </fieldset>
  );
}
