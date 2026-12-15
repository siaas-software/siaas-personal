"use client";
import { Tooltip } from "@fluentui/react-components";
import { Bot, Info } from "lucide-react";
import { useInterfaceLanguage } from "./interface-language";
import { useEffect, useState } from "react";
import { agentStatusText, type AgentEligibility } from "@/lib/agent-policy";

export function AgentStatus({
  model,
  runtime,
}: {
  model: string | null;
  runtime: import("@/lib/ollama").OllamaRuntime;
}) {
  const [result, setResult] = useState<{
    model: string;
    status?: AgentEligibility;
  }>();
  useEffect(() => {
    if (!model) return;
    const controller = new AbortController();
    fetch(`/api/local/models?model=${encodeURIComponent(model)}`, {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("Model unavailable");
        const status: AgentEligibility = await response.json();
        if (!controller.signal.aborted) setResult({ model, status });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ model });
      });
    return () => controller.abort();
  }, [model, runtime]);
  const it = useInterfaceLanguage();
  if (!model) return null;
  const checking = result?.model !== model;
  const status = checking ? undefined : result.status;
  const label = checking
    ? it
      ? "Verifica…"
      : "Checking…"
    : status?.enabled
      ? it
        ? "Agente attivo"
        : "Agent active"
      : it
        ? "Chat standard"
        : "Standard chat";
  const hint = checking
    ? label
    : !it
      ? agentStatusText(status)
      : !status
        ? "Verifica modello non disponibile."
        : status.enabled
          ? "Ollama dichiara il supporto degli strumenti. Verifica i risultati."
          : status.reason === "no-tools"
            ? "Il modello non dichiara il supporto degli strumenti."
            : "La modalità agente richiede un modello di chat locale.";
  const Icon = status?.enabled ? Bot : Info;
  return (
    <Tooltip content={hint} relationship="description">
      <span className="agent-state" role="status" tabIndex={0}>
        <Icon aria-hidden size={15} />
        {label}
      </span>
    </Tooltip>
  );
}
