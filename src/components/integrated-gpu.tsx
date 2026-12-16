"use client";
import { useEffect, useState } from "react";
import { useInterfaceLanguage } from "./interface-language";
import { CapabilitySwitch } from "./settings-controls";
import {
  modelKey,
  memoryPlacement,
  type OverviewSnapshot,
} from "@/lib/overview";

type Status = NonNullable<
  Awaited<ReturnType<NonNullable<Window["siaasDesktop"]>["integratedGpu"]>>
>;

export function IntegratedGpu({ connected }: { connected: boolean }) {
  const it = useInterfaceLanguage();
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const bridge = window.siaasDesktop;
    if (!bridge?.integratedGpu) return;
    let active = true;
    bridge
      .integratedGpu()
      .then((result) => {
        if (active) {
          setStatus(result);
          setFailed(!result);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);
  const error = failed && (
    <p role="alert">
      {it
        ? "Impostazione GPU non disponibile. Riapri le impostazioni."
        : "GPU setting unavailable. Reopen Settings."}
    </p>
  );
  if (!status) return error;
  return (
    <>
      {status.adapters.length > 0 && (
        <p>
          {it ? "Schede video rilevate" : "Graphics adapters"} ·{" "}
          {status.adapters.join(", ")}
        </p>
      )}
      <CapabilitySwitch
        label={it ? "Consenti GPU integrate" : "Allow integrated GPUs"}
        checked={status.allow}
        disabled={busy}
        hint={
          it
            ? "Vale per tutti i modelli al prossimo avvio di Ollama da SIAAS. Anche Auto può usare la GPU. Solo CPU resta disponibile."
            : "Applies to all models next time SIAAS starts Ollama. Auto may also use the GPU. CPU only remains available."
        }
        onChange={async (enabled) => {
          setBusy(true);
          try {
            const next = await window.siaasDesktop?.integratedGpu(enabled);
            if (!next) throw Error();
            setStatus(next);
            setFailed(false);
          } catch {
            setFailed(true);
          } finally {
            setBusy(false);
          }
        }}
      />
      <p role="status">
        {status.managed
          ? it
            ? "Ollama avviato da SIAAS. Dopo una modifica, termina le richieste e riapri SIAAS."
            : "SIAAS started Ollama. After a change, finish your requests and restart SIAAS."
          : connected
            ? it
              ? "Ollama esterno. SIAAS non lo modifica. Per applicare la scelta, termina le richieste, chiudi SIAAS, esci da Ollama e riapri solo SIAAS."
              : "External Ollama is unchanged. To apply this setting, finish requests, close SIAAS, quit Ollama and reopen only SIAAS."
            : it
              ? "Riapri SIAAS per avviare Ollama se installato."
              : "Reopen SIAAS to start Ollama if installed."}
        {status.configured &&
          (it
            ? " Le variabili GPU già configurate hanno la precedenza."
            : "Existing GPU environment settings take precedence.")}
      </p>
      {error}
    </>
  );
}

// An explicit snapshot avoids polling or claiming per-request utilization.
export function PlacementCheck({ model }: { model: string }) {
  const it = useInterfaceLanguage();
  const [result, setResult] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!result) return;
    const timer = setTimeout(() => setResult(""), 15000);
    return () => clearTimeout(timer);
  }, [result]);
  async function check() {
    setBusy(true);
    setResult("");
    try {
      const response = await fetch("/api/local/overview", {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok) throw Error();
      const snapshot: OverviewSnapshot = await response.json();
      const row = snapshot.models.find((m) => m.name === modelKey(model));
      if (!snapshot.connected || !row || row.loaded === null) throw Error();
      const place = memoryPlacement(row);
      if (!row.loaded)
        setResult(it ? "Modello non caricato" : "Model not loaded");
      else if (!place) throw Error();
      else
        setResult(
          (it ? "Memoria modello · " : "Model memory · ") +
            place +
            (place === "CPU"
              ? it
                ? " · Vedi Impostazioni → Ollama"
                : " · See Settings → Ollama"
              : ""),
        );
    } catch {
      setResult(
        it ? "Memoria modello non rilevata" : "Model memory unavailable",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className="button compact"
        disabled={busy}
        onClick={check}
      >
        {it ? "Verifica GPU" : "Check GPU"}
      </button>
      {result && <span role="status">{result}</span>}
    </>
  );
}
