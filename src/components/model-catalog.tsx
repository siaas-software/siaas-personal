"use client";
import { Button, Select } from "@fluentui/react-components";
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
  downloading,
  refresh,
  onDownload,
  onSelect,
}: {
  runtime: OllamaRuntime;
  advice: ModelAdvice;
  selected?: string | null;
  busy: boolean;
  downloading: string;
  refresh: () => Promise<unknown>;
  onDownload: (id: string) => void;
  onSelect?: (id: string) => void;
}) {
  const it = useInterfaceLanguage();
  const t = (en: string, italian: string) => (it ? italian : en);
  const [catalog, setCatalog] = useState<CatalogModel[]>([]);
  const [updatedAt, setUpdatedAt] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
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
    const estimates = new Map(
      recommendations(advice.hardware, [...all.values()]).map((m) => [m.id, m]),
    );
    const rank = (m: CatalogModel & { installed: boolean }) =>
      m.id === downloading
        ? 0
        : selected === "ollama/" + m.id
          ? 1
          : m.installed
            ? 2
            : estimates.get(m.id)?.fits
              ? 3
              : estimates.has(m.id)
                ? 5
                : 4;
    const q = query.trim().toLowerCase();
    return [...all.values()]
      .filter(
        (m) =>
          (filter === "all" ||
            (filter === "installed" && m.installed) ||
            (filter === "catalog" && !m.installed) ||
            (filter === "fits" && !m.installed && estimates.get(m.id)?.fits)) &&
          `${m.id} ${m.name}`.toLowerCase().includes(q),
      )
      .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  }, [
    catalog,
    runtime.models,
    query,
    filter,
    advice.hardware,
    downloading,
    selected,
  ]);
  const compatibility = recommendations(advice.hardware, models);
  const pages = Math.max(1, Math.ceil(models.length / PAGE_SIZE));
  const current = Math.min(page, pages);
  const visible = models.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  if (!runtime.connected)
    return (
      <section className="panel settings-panel">
        <h2>{t("Ollama disconnected", "Ollama disconnesso")}</h2>
        <p role="status">
          {t(
            "Connect local Ollama to check installed models and install from the catalog.",
            "Connetti Ollama locale per controllare i modelli installati e usare il catalogo.",
          )}
        </p>
        <Button disabled={busy} onClick={() => void refresh()}>
          {t("Check Ollama", "Verifica Ollama")}
        </Button>
      </section>
    );
  return (
    <section
      className="panel delivery-panel settings-panel model-catalog"
      aria-label="Model catalog"
    >
      <div className="section-toolbar">
        <div>
          <h2>{t("Local model catalog", "Catalogo dei modelli locali")}</h2>
          <p className="muted small">
            {t(
              "This selection covers part of the Ollama library. Availability may change. Hardware estimates describe possible performance. Check the author’s license before installing, then assign separately.",
              "Selezione di tag della libreria Ollama. Disponibilità variabile e prestazioni stimate. Verifica licenza e limiti d’uso prima di installare. Assegna separatamente.",
            )}
          </p>
        </div>
        <button
          className="button compact"
          disabled={loading || busy}
          onClick={() => {
            void refresh();
            setRefreshKey((n) => n + 1);
          }}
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
        <Select
          aria-label={t("Model filter", "Filtro modelli")}
          value={filter}
          onChange={(event) => {
            setFilter(event.target.value);
            setPage(1);
          }}
        >
          <option value="all">{t("All models", "Tutti i modelli")}</option>
          <option value="installed">{t("Installed", "Installati")}</option>
          <option value="catalog">{t("Not installed", "Da installare")}</option>
          <option value="fits">
            {t("Fits estimates", "Entro le risorse stimate")}
          </option>
        </Select>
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
              {downloading === m.id
                ? t("DOWNLOADING", "DOWNLOAD IN CORSO")
                : selected === "ollama/" + m.id
                  ? m.installed
                    ? t("INSTALLED · ASSIGNED", "INSTALLATO · ASSEGNATO")
                    : t("ASSIGNED · MISSING", "ASSEGNATO · ASSENTE")
                  : m.installed
                    ? t("INSTALLED", "INSTALLATO")
                    : t("CATALOG", "CATALOGO")}
            </span>
            <h3>{m.name}</h3>
            <ModelHardwareNote
              model={compatibility.find(
                (option) =>
                  option.id === m.id &&
                  (!m.installed || option.label !== "Insufficient disk space"),
              )}
            />
            {m.installed && <InstalledDetails id={m.id} runtime={runtime} />}
            <details open>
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
                      ? t("Estimates", "Stime")
                      : t("Catalog", "Catalogo")}{" "}
                    · {estimate.downloadGB} GB
                    <br />
                    RAM {estimate.ramGB} GB · {t("Free disk", "Disco libero")}{" "}
                    {estimate.diskGB} GB
                  </p>
                ) : (
                  <p className="small">
                    {t(
                      "Unknown size. Check requirements first.",
                      "Dimensioni ignote. Verifica prima i requisiti.",
                    )}
                  </p>
                );
              })()}
              <code>{m.id}</code>
              <a
                href={`https://ollama.com/${m.family.includes("/") ? "" : "library/"}${m.id}`}
                target="_blank"
                rel="noreferrer"
              >
                {t("Model and license ↗", "Modello e licenza ↗")}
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
                {downloading === m.id
                  ? t("Downloading…", "Download…")
                  : t("Install", "Installa")}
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

function InstalledDetails({
  id,
  runtime,
}: {
  id: string;
  runtime: OllamaRuntime;
}) {
  const it = useInterfaceLanguage();
  const bytes = runtime.models.find((m) => m.id === "ollama/" + id)?.bytes;
  const [capability, setCapability] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    setCapability("");
    fetch("/api/local/models?model=" + encodeURIComponent("ollama/" + id), {
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw Error();
        const { supportsTools } = await response.json();
        if (!controller.signal.aborted)
          setCapability(
            supportsTools ? (it ? "Chat · strumenti" : "Chat · tools") : "Chat",
          );
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setCapability(
            it ? "Capacità non verificate" : "Capabilities unverified",
          );
      });
    return () => controller.abort();
  }, [id, it, runtime]);
  return (
    <span className="small">
      {bytes ? (bytes / 1e9).toFixed(2) + " GB · " : ""}
      {capability}
    </span>
  );
}
