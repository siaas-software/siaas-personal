"use client";
import { useInterfaceLanguage } from "./interface-language";
export function ModelHardwareNote({
  model,
}: {
  model?: { fits: boolean; label: string };
}) {
  const it = useInterfaceLanguage();
  const labels: Record<string, string> = {
    "Insufficient disk space": "Spazio su disco insufficiente",
    "Insufficient RAM": "RAM insufficiente",
    "Memory fits acceleration budget; verify Ollama GPU support":
      "Memoria sufficiente per l’accelerazione. Verifica il supporto GPU di Ollama.",
    "CPU · slower response; GPU offload may be partial":
      "CPU · risposta più lenta, accelerazione GPU anche parziale",
  };
  if (!model) return null;
  return (
    <p
      className={`model-hardware-note ${model.fits ? "muted" : "hardware-warning"}`}
    >
      {it ? (labels[model.label] ?? model.label) : model.label}
    </p>
  );
}
