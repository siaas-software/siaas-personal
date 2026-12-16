"use client";
import { createContext, useContext, useState } from "react";
import { Select } from "@fluentui/react-components";
import {
  executionPreferences,
  type Assistant,
  type ExecutionPreference,
} from "@/lib/catalog";
import type { OllamaRuntime } from "@/lib/ollama";
import { AgentStatus } from "./agent-status";
import { useInterfaceLanguage } from "./interface-language";
import { IntegratedGpu, PlacementCheck } from "./integrated-gpu";
import { SettingsRow } from "./settings-controls";

export const ExecutionContext = createContext<{
  global: ExecutionPreference;
  assistants: Assistant[];
  runtime: OllamaRuntime;
  refresh: () => void;
  configure: () => void;
  save: (
    execution: ExecutionPreference | null,
    assistantId?: string,
  ) => Promise<void>;
} | null>(null);

export function ExecutionControl({
  assistantId,
  compact = false,
}: {
  assistantId?: string;
  compact?: boolean;
}) {
  const state = useContext(ExecutionContext);
  const it = useInterfaceLanguage();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  if (!state) return null;
  const labels = {
    auto: "Auto",
    cpu: it ? "Solo CPU" : "CPU only",
    gpu: it ? "Preferisci GPU" : "Prefer GPU",
  };
  const label = it ? "Preferenza hardware" : "Hardware preference";
  const hint = it
    ? "Dalla prossima richiesta. Ollama decide se e quanto usare la GPU."
    : "Applies to subsequent requests. Ollama decides how much GPU acceleration is possible.";
  const value = assistantId
    ? (state.assistants.find((a) => a.id === assistantId)?.execution ?? "")
    : state.global;
  const id = "execution-" + (assistantId ?? "default");
  const field = (
    <>
      <Select
        id={id}
        aria-label={label}
        title={hint}
        value={value}
        disabled={saving}
        onChange={async (event) => {
          event.stopPropagation();
          const preference = event.target.value as ExecutionPreference | "";
          setSaving(true);
          setError("");
          try {
            await state.save(preference || null, assistantId);
          } catch {
            setError(
              it ? "Preferenza non salvata." : "Could not save preference.",
            );
          } finally {
            setSaving(false);
          }
        }}
      >
        {assistantId && (
          <option value="">
            {it ? "Usa globale" : "Use global setting"} · {labels[state.global]}
          </option>
        )}
        {executionPreferences.map((key) => (
          <option key={key} value={key}>
            {labels[key]}
          </option>
        ))}
      </Select>
      {error && <span role="alert">{error}</span>}
    </>
  );
  return compact ? (
    field
  ) : (
    <>
      <SettingsRow label={label} htmlFor={id} hint={hint}>
        {field}
      </SettingsRow>
      {!assistantId && <IntegratedGpu connected={state.runtime.connected} />}
    </>
  );
}

export function ChatToolbar({
  assistants,
  project = false,
}: {
  assistants: Assistant[];
  project?: boolean;
}) {
  const state = useContext(ExecutionContext);
  const it = useInterfaceLanguage();
  const [chosen, setChosen] = useState("");
  const assistant = assistants.find((a) => a.id === chosen) ?? assistants[0];
  if (!state || !assistant) return null;
  const { connected, models } = state.runtime;
  // The workbench keeps a draft assistant. Read its committed preference
  // from the same live list as the selector after a toolbar change.
  const preference = state.assistants.find((a) => a.id === assistant.id)?.execution ?? state.global;
  const model = models.find((m) => m.id === assistant.model_id);
  const available = connected && model?.available;
  const name =
    model?.name ??
    assistant.model_id?.replace(/^ollama\//, "") ??
    (it ? "Nessun modello" : "No model");
  return (
    <div
      className="chat-toolbar"
      role="group"
      aria-label={it ? "Modello ed esecuzione" : "Model and execution"}
    >
      {project && (
        <Select
          aria-label={
            it ? "Preferenze per assistente" : "Preferences by assistant"
          }
          value={assistant.id}
          title={
            it
              ? "Mostra le preferenze senza modificare il flusso"
              : "Inspect preferences without changing project routing"
          }
          onChange={(event) => setChosen(event.target.value)}
        >
          {assistants.map((a) => (
            <option value={a.id} key={a.id}>
              {a.name}
            </option>
          ))}
        </Select>
      )}
      <span className="runtime-state" data-connected={connected}>
        Ollama ·{" "}
        {connected
          ? it
            ? "Connesso"
            : "Connected"
          : it
            ? "Disconnesso"
            : "Disconnected"}
      </span>
      <span className="assigned-model" title={assistant.model_id ?? name}>
        {name}
        {connected &&
          assistant.model_id &&
          !available &&
          (it ? " · Non disponibile" : " · Unavailable")}
      </span>
      <ExecutionControl key={assistant.id} assistantId={assistant.id} compact />
      {available && assistant.model_id && preference === "gpu" && (
        <PlacementCheck key={assistant.id + ":" + assistant.model_id} model={assistant.model_id} />
      )}
      {!connected && (
        <button
          type="button"
          className="button compact"
          title={state.runtime.message}
          onClick={state.refresh}
        >
          {it ? "Verifica Ollama" : "Check Ollama"}
        </button>
      )}
      {!available && !project && (
        <button
          type="button"
          className="button compact"
          title={
            it
              ? "Calcoli e ricerca restano disponibili"
              : "Local calculations and search remain available"
          }
          onClick={state.configure}
        >
          {it ? "Configura modello" : "Configure model"}
        </button>
      )}
      {available && (
        <AgentStatus
          runtime={state.runtime}
          key={assistant.model_id}
          model={assistant.model_id}
        />
      )}
    </div>
  );
}
