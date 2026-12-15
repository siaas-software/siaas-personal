"use client";
import { useEffect, useRef, useState } from "react";
import { LoaderCircle, X } from "lucide-react";
import { EMBEDDING_MODEL } from "@/lib/catalog";
import type { OllamaRuntime } from "@/lib/ollama";
import { SettingsLayout } from "./settings-sections";
import { SettingsRow } from "./settings-controls";
import { Button, Select } from "@fluentui/react-components";
import { AgentStatus } from "./agent-status";
import { useInterfaceLanguage } from "./interface-language";
import { ModelCatalog } from "./model-catalog";
import { HardwareAdvisor } from "./hardware-advisor";
export function LocalSetup({
  runtime,
  model,
  onModel,
  refresh,
}: {
  runtime: OllamaRuntime;
  model?: string | null;
  onModel?: (id: string | null) => Promise<void>;
  refresh: () => Promise<unknown>;
}) {
  const it = useInterfaceLanguage(),
    t = (en: string, italian: string) => (it ? italian : en);
  const [choice, choose] = useState(model ?? "");
  useEffect(() => choose(model ?? ""), [model]);
  const installed = runtime.models.filter((m) => m.available);
  const assigned = installed.find((m) => m.id === model);
  const [selecting, setSelecting] = useState(false);
  const [downloading, setDownloading] = useState("");
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [setup, setSetup] = useState(false);
  const [setupMessage, setSetupMessage] = useState("");
  const [desktopBridge, setDesktopBridge] = useState(false);
  useEffect(() => {
    setDesktopBridge(!!window.siaasDesktop);
    let active = true;
    void window.siaasDesktop?.getSetupError().then((message) => {
      if (active && message) setError(message);
    });
    const unsubscribe = window.siaasDesktop?.onSetupProgress((event) =>
      setSetupMessage(event.message),
    );
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, []);
  async function setupOllama() {
    if (!window.siaasDesktop) return;
    setSetup(true);
    setError("");
    setSetupMessage("Checking Ollama…");
    try {
      const result = await window.siaasDesktop.setupOllama();
      if (!result.ok) throw new Error(result.error || "Setup failed.");
      setSetupMessage(result.message || "Ollama is ready.");
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSetup(false);
    }
  }
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  async function download(id: string) {
    if (abort.current || !runtime.connected) return;
    setSetupMessage("");
    setDownloading(id);
    setError("");
    setProgress(t("Starting download…", "Avvio download…"));
    abort.current = new AbortController();
    try {
      const res = await fetch("/api/local/models", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model: id }),
        signal: abort.current.signal,
      });
      if (!res.ok) throw new Error((await res.json()).error);
      const reader = res.body!.getReader(),
        decoder = new TextDecoder();
      let buffer = "",
        success = false;
      try {
        for (;;) {
          const part = await reader.read();
          buffer += decoder.decode(part.value, { stream: !part.done });
          const lines = buffer.split("\n");
          buffer = lines.pop() || "";
          if (part.done && buffer.trim()) lines.push(buffer);
          if (buffer.length > 1_000_000)
            throw new Error("Invalid download response.");
          for (const line of lines) {
            if (!line.trim()) continue;
            const event = JSON.parse(line);
            if (event.error)
              throw new Error(
                "Ollama did not complete the download: " +
                  String(event.error).slice(0, 300),
              );
            if (event.status === "success") success = true;
            setProgress(
              event.total
                ? `${t("Layer", "Livello")} · ${Math.min(100, Math.round((100 * (event.completed || 0)) / event.total))}%`
                : event.status === "success"
                  ? "Model ready"
                  : "Preparing model…",
            );
          }
          if (part.done) break;
        }
      } finally {
        await reader.cancel().catch(() => {});
      }
      if (!success)
        throw new Error(t("Download interrupted.", "Download interrotto."));
      const snapshot = (await refresh()) as { runtime?: OllamaRuntime } | null;
      const verified =
        id === EMBEDDING_MODEL
          ? snapshot?.runtime?.embeddingReady
          : snapshot?.runtime?.models.some(
              (m) => m.id === "ollama/" + id && m.available,
            );
      if (!verified)
        throw new Error(
          t(
            "Pull complete. Could not confirm a local installation. Check Ollama.",
            "Download completato. Installazione locale non confermata. Verifica Ollama.",
          ),
        );
      setSetupMessage(id + t(" installed.", " installato."));
    } catch (e) {
      if ((e as Error).name !== "AbortError") await refresh();
      setError(
        (e as Error).name === "AbortError"
          ? t(
              "Download stopped. Ollama may retain partial data.",
              "Download interrotto. Ollama potrebbe conservare dati parziali.",
            )
          : (e as Error).message,
      );
    } finally {
      setDownloading("");
      abort.current = null;
    }
  }
  function selectModel(id: string | null) {
    if (!onModel) return;
    setSelecting(true);
    setError("");
    void onModel(id)
      .catch((e) => setError(e.message))
      .finally(() => setSelecting(false));
  }
  const locked = selecting || !!downloading || setup;
  const assignment = (
    <section className="panel settings-panel">
      <h2>{t("Assistant model", "Modello assistente")}</h2>
      <SettingsRow
        label={t("Current assignment", "Assegnazione corrente")}
        hint={t(
          "Native actions and calculations work without a chat model.",
          "Azioni native e calcoli funzionano anche senza un modello di chat.",
        )}
      >
        <span className="model-tag">
          {assigned?.name ?? model ?? t("Software only", "Solo software")}
        </span>
      </SettingsRow>
      {model && <AgentStatus runtime={runtime} model={model} />}
      <SettingsRow
        label={t("Runtime", "Ambiente locale")}
        hint={t(
          "Ollama runs locally on this computer.",
          "Ollama viene eseguito su questo computer.",
        )}
      >
        <strong>
          {runtime.connected
            ? t("Ollama connected", "Ollama connesso")
            : t("Ollama unavailable", "Ollama non disponibile")}
        </strong>
      </SettingsRow>
      {!runtime.connected ? (
        <div className="notice">
          <div>
            <strong>
              {t("Open Ollama to begin", "Apri Ollama per iniziare")}
            </strong>
            <p>
              {t(
                "Start an existing installation or install Ollama to use local models.",
                "Avvia o installa Ollama per utilizzare i modelli locali.",
              )}
            </p>
            {desktopBridge && (
              <p>
                <button
                  className="button primary"
                  disabled={setup}
                  onClick={() => void setupOllama()}
                >
                  {setup
                    ? t("Setting up…", "Configurazione…")
                    : t(
                        "Set up Ollama automatically",
                        "Configura Ollama automaticamente",
                      )}
                </button>
              </p>
            )}
            <a
              href="https://ollama.com/download"
              target="_blank"
              rel="noreferrer"
            >
              {t("Manual installation ↗", "Installazione manuale ↗")}
            </a>
            <p>
              <button className="button" onClick={() => void refresh()}>
                {t("Check connection", "Verifica connessione")}
              </button>
            </p>
          </div>
        </div>
      ) : null}
      <SettingsRow
        label={t("Chat model", "Modello di chat")}
        htmlFor="assistant-model-choice"
        hint={t(
          "Apply to this assistant only. Removing the assignment keeps the local files.",
          "Applica solo a questo assistente. Rimuovere l’assegnazione conserva i file locali.",
        )}
      >
        <Select
          id="assistant-model-choice"
          value={choice}
          disabled={locked}
          onChange={(_, x) => choose(x.value)}
        >
          <option value="">{t("Software only", "Solo software")}</option>
          {model && !assigned && (
            <option disabled value={model}>
              {model} · {t("Unavailable", "Non disponibile")}
            </option>
          )}
          {installed.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </Select>
      </SettingsRow>
      <div className="settings-actions">
        <Button
          disabled={locked || choice === (model ?? "")}
          onClick={() => choose(model ?? "")}
        >
          {t("Cancel", "Annulla")}
        </Button>
        <Button
          appearance="primary"
          disabled={
            locked ||
            choice === (model ?? "") ||
            (!!choice && !installed.some((m) => m.id === choice))
          }
          onClick={() => selectModel(choice || null)}
        >
          {choice
            ? t("Assign model", "Assegna modello")
            : t("Use software only", "Usa solo software")}
        </Button>
      </div>
      <h3>
        {t("Installed chat models", "Modelli di chat installati")} ·{" "}
        {installed.length}
      </h3>
      {installed.map((m) => (
        <SettingsRow key={m.id} label={m.name} hint={m.id.slice(7)}>
          <Button
            disabled={locked || m.id === model}
            onClick={() => selectModel(m.id)}
          >
            {m.id === model
              ? t("Assigned", "Assegnato")
              : t("Use for assistant", "Usa per assistente")}
          </Button>
        </SettingsRow>
      ))}
      {!installed.length && (
        <p>
          {runtime.connected
            ? t(
                "Choose a model from the catalog to download it.",
                "Scegli un modello dal catalogo per scaricarlo.",
              )
            : t(
                "Connect Ollama to detect installed models.",
                "Connetti Ollama per rilevare i modelli installati.",
              )}
        </p>
      )}
      <details open>
        <summary>{t("Runtime details", "Dettagli ambiente locale")}</summary>
        <p>{runtime.message}</p>
      </details>
    </section>
  );
  const documents = (
    <section className="panel settings-panel">
      <h2>{t("Document processing", "Elaborazione documenti")}</h2>
      <p>
        {t(
          "The document model finds relevant passages. It is separate from the chat model. Excel and CSV analysis runs without embeddings.",
          "Il modello per i documenti trova passaggi pertinenti ed è indipendente dalla chat. L’analisi Excel e CSV non richiede embedding.",
        )}
      </p>
      <SettingsRow
        label="EmbeddingGemma"
        hint={t(
          "About 0.6 GB · local indexing",
          "Circa 0,6 GB · indicizzazione locale",
        )}
      >
        <Button
          disabled={!runtime.connected || locked || runtime.embeddingReady}
          onClick={() => void download(EMBEDDING_MODEL)}
        >
          {runtime.embeddingReady
            ? t("Ready", "Pronto")
            : t("Download for documents", "Scarica per i documenti")}
        </Button>
      </SettingsRow>
      {!runtime.connected && (
        <p>
          {t(
            "Connect Ollama to download.",
            "Connetti Ollama per scaricare il modello.",
          )}
        </p>
      )}
    </section>
  );
  return (
    <div className="local-setup model-settings">
      {setupMessage && (
        <div className="notice" role="status">
          {setup && <LoaderCircle className="spin" size={18} />}
          <span>{setupMessage}</span>
          {setup && (
            <button
              className="button compact"
              onClick={() => void window.siaasDesktop?.cancelSetup()}
            >
              Cancel download
            </button>
          )}
        </div>
      )}
      {error && (
        <p className="notice error" role="alert">
          {error}
        </p>
      )}
      {downloading && (
        <div className="notice" role="status">
          <LoaderCircle className="spin" size={18} />
          {downloading} · {progress}
          <button
            className="button compact"
            onClick={() => abort.current?.abort()}
          >
            <X size={14} />
            {t("Cancel", "Annulla")}
          </button>
        </div>
      )}
      <HardwareAdvisor
        layout={(hardware, catalog) => (
          <SettingsLayout
            italian={it}
            sections={[
              {
                id: "assignment",
                label: t("Assignment", "Assegnazione"),
                content: assignment,
              },
              {
                id: "catalog",
                label: t("Catalog", "Catalogo"),
                content: catalog,
              },
              {
                id: "hardware",
                label: t("Compatibility", "Compatibilità"),
                content: hardware,
              },
              {
                id: "documents",
                label: t("Documents", "Documenti"),
                content: documents,
              },
            ]}
          />
        )}
        renderCatalog={(advice) => (
          <ModelCatalog
            runtime={runtime}
            advice={advice}
            selected={model}
            busy={locked}
            downloading={downloading}
            refresh={refresh}
            onDownload={(id) => void download(id)}
            onSelect={onModel ? (id) => selectModel("ollama/" + id) : undefined}
          />
        )}
        desktop
      />
    </div>
  );
}
