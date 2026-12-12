"use client";
import { Button, Switch } from "@fluentui/react-components";
import { useInterfaceLanguage } from "./interface-language";
import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, Download, Search } from "lucide-react";
import type { OllamaRuntime } from "@/lib/ollama";
import type { CatalogModel } from "@/lib/model-catalog";

import { recommendations, type ModelAdvice } from "@/lib/hardware";
import { ModelHardwareNote } from "./model-recommendation";

const PAGE_SIZE = 12;
export function ModelCatalog({
  runtime,
  advice,
  selected,
  busy,
  onDownload,
  onSelect,
}: {
  runtime: OllamaRuntime;
  advice: ModelAdvice;
  selected?: string | null;
  busy: boolean;
  onDownload: (id: string) => void;
  onSelect?: (id: string) => void;
}) {
  const it = useInterfaceLanguage();
  const t = (en: string, italian: string) => (it ? italian : en);
  const [catalog, setCatalog] = useState<CatalogModel[]>([]);
  const [updatedAt, setUpdatedAt] = useState("");
  const [query, setQuery] = useState("");
  const [installedOnly, setInstalledOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [warning, setWarning] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setWarning("");
    fetch(`/api/local/model-catalog${refreshKey ? "?refresh=1" : ""}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Catalog unavailable.");
        if (controller.signal.aborted) return;
        setCatalog(data.models);
        advice.onCatalogChange?.(data.models);
        setUpdatedAt(data.updatedAt);
        setWarning(data.warning ?? "");
      })
      .catch((error) => {
        if (!controller.signal.aborted) setWarning(error.message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [refreshKey, advice.onCatalogChange]);
  const models = useMemo(() => {
    const all = new Map(catalog.map((m) => [m.id, { ...m, installed: false }]));
    for (const m of runtime.models.filter((m) => m.available)) {
      const id = m.id.slice(7);
      all.set(id, {
        ...(all.get(id) ?? { id, name: m.name, family: id.split(":")[0] }),
        installed: true,
      });
    }
    const q = query.trim().toLowerCase();
    return [...all.values()]
      .filter(
        (m) =>
          (!installedOnly || m.installed) &&
          `${m.id} ${m.name}`.toLowerCase().includes(q),
      )
      .sort(
        (a, b) =>
          Number(b.installed) - Number(a.installed) ||
          a.name.localeCompare(b.name),
      );
  }, [catalog, runtime.models, query, installedOnly]);
  const compatibility = recommendations(advice.hardware, models);
  const pages = Math.max(1, Math.ceil(models.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const visible = models.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  return (
    <section
      className="panel delivery-panel settings-panel model-catalog"
      aria-label="Model catalog"
    >
      <div className="section-toolbar">
        <div>
          <h2>{t("All models", "Tutti i modelli")}</h2>
          <p className="muted small">
            {t(
              "Downloads stay on this PC. Assign a model separately.",
              "I download restano sul PC. Assegna separatamente il modello.",
            )}
          </p>
        </div>
        <button
          className="button compact"
          disabled={loading || busy}
          onClick={() => setRefreshKey((n) => n + 1)}
        >
          {t("Refresh catalog", "Aggiorna catalogo")}
        </button>
      </div>
      <div className="model-catalog-filters">
        <label className="search-field">
          <Search size={16} />
          <input
            aria-label={t("Search models", "Cerca modelli")}
            type="search"
            placeholder={t(
              "Name, family or size…",
              "Nome, famiglia o dimensione…",
            )}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(1);
            }}
          />
        </label>
        <Switch
          label={t("Installed only", "Solo installati")}
          checked={installedOnly}
          onChange={(_, x) => {
            setInstalledOnly(x.checked);
            setPage(1);
          }}
        />
      </div>
      {warning && (
        <p className="notice" role="status">
          {warning}
        </p>
      )}
      <p className="muted small" role="status">
        {loading
          ? t("Loading catalog…", "Caricamento catalogo…")
          : models.length +
            " " +
            t("models", "modelli") +
            " · " +
            t("page", "pagina") +
            " " +
            current +
            " " +
            t("of", "di") +
            " " +
            pages}
        {updatedAt && " · " + t("Updated", "Aggiornato") + " " + updatedAt}
      </p>
      <div className="hardware-models">
        {visible.map((m) => (
          <article
            key={m.id}
            className={`hardware-card ${selected === `ollama/${m.id}` ? "chosen" : ""}`}
          >
            <span className="eyebrow">
              {m.installed
                ? t("INSTALLED", "INSTALLATO")
                : t("OLLAMA CATALOG", "CATALOGO OLLAMA")}
            </span>
            <h3>{m.name}</h3>
            <ModelHardwareNote
              model={compatibility.find((option) => option.id === m.id)}
            />
            <details>
              <summary>{t("Requirements", "Requisiti")}</summary>
              {(() => {
                const estimate = compatibility.find(
                  (option) => option.id === m.id,
                );
                return estimate ? (
                  <p className="small">
                    {estimate.sizeB}B · {estimate.quantization}
                    <br />
                    {estimate.estimated
                      ? "Estimated"
                      : "Catalog"} download: {estimate.downloadGB} GB · RAM
                    budget: {estimate.ramGB} GB · runtime: {estimate.memoryGB}{" "}
                    GB · free disk: {estimate.diskGB} GB
                  </p>
                ) : (
                  <p className="small">
                    Parameter size unknown. Check model requirements before
                    downloading.
                  </p>
                );
              })()}
              <code>{m.id}</code>
              <a
                href={`https://ollama.com/${m.family.includes("/") ? "" : "library/"}${m.family}`}
                target="_blank"
                rel="noreferrer"
              >
                {t("Details and requirements ↗", "Dettagli e requisiti ↗")}
              </a>
            </details>
            {!m.installed && (
              <Button
                icon={<Download size={14} />}
                disabled={
                  busy ||
                  !runtime.connected ||
                  compatibility.some(
                    (option) =>
                      option.id === m.id &&
                      advice.hardware.disk < option.diskGB,
                  )
                }
                onClick={() => onDownload(m.id)}
              >
                {t("Download model", "Scarica modello")}
              </Button>
            )}
            {onSelect && m.installed && (
              <Button
                disabled={busy || selected === "ollama/" + m.id}
                onClick={() => onSelect(m.id)}
              >
                {selected === "ollama/" + m.id
                  ? t("Selected", "Selezionato")
                  : t("Use for assistant", "Usa per assistente")}
              </Button>
            )}
          </article>
        ))}
      </div>
      {!loading && !visible.length && (
        <p>{t("No models match your search.", "Nessun modello trovato.")}</p>
      )}
      <nav className="catalog-pagination" aria-label="Model pages">
        <button
          className="button compact"
          disabled={current === 1}
          onClick={() => setPage(current - 1)}
        >
          <ChevronLeft size={16} />
          {t("Previous", "Precedente")}
        </button>
        <span>
          {current} / {pages}
        </span>
        <button
          className="button compact"
          disabled={current === pages}
          onClick={() => setPage(current + 1)}
        >
          {t("Next", "Successiva")}
          <ChevronRight size={16} />
        </button>
      </nav>
    </section>
  );
}
