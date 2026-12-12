"use client";
import { useCallback, useEffect, useState } from "react";
import type {
  inspectDatasets,
  relationshipCandidates,
} from "@/lib/structured/store";
import type { Relationship, Mapping, ColumnType } from "@/lib/structured/types";
import type { AnalysisResult } from "@/lib/structured/engine";
import {
  Button,
  Checkbox,
  Field,
  Select,
  Radio,
  RadioGroup,
  SpinButton,
  Switch,
} from "@fluentui/react-components";
import { useInterfaceLanguage } from "./interface-language";
import { CapabilitySwitch, SettingsRow } from "./settings-controls";
import { isPartitionName } from "@/lib/structured/import-review";
type Inspection = Omit<
  ReturnType<typeof inspectDatasets>[number],
  "rows" | "rawPreview"
>;
function useText() {
  const it = useInterfaceLanguage();
  return (en: string, italian: string) => (it ? italian : en);
}

async function request(assistantId: string, body?: object) {
  const response = await fetch(
    `/api/local/structured?assistant=${encodeURIComponent(assistantId)}&view=configuration`,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ assistantId, ...body }),
        }
      : undefined,
  );
  const result = await response.json();
  if (!response.ok)
    throw new Error(result.error ?? "Structured analysis failed.");
  return result;
}
export function StructuredKnowledge({
  documentId,
  assistantId,
  active,
  revision,
}: {
  assistantId: string;
  documentId: string;
  active: boolean;
  revision: number;
}) {
  const t = useText();
  const [sheet, setSheet] = useState("");
  const [visited, visit] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [data, setData] = useState<{
    datasets: Inspection[];
    relationships: Relationship[];
    candidates: ReturnType<typeof relationshipCandidates>;
  }>({ datasets: [], relationships: [], candidates: [] });
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [notice, setNotice] = useState("");
  const [left, setLeft] = useState(""),
    [right, setRight] = useState(""),
    [leftColumn, setLeftColumn] = useState(""),
    [rightColumn, setRightColumn] = useState("");
  const [cardinality, setCardinality] =
    useState<Relationship["cardinality"]>("many-to-one");
  const [plan, setPlan] = useState(""),
    [result, setResult] = useState<AnalysisResult | null>(null);
  const load = useCallback(async () => {
    setData(await request(assistantId));
    setLoaded(true);
  }, [assistantId]);
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    void request(assistantId)
      .then((next) => {
        if (!cancelled) {
          setData(next);
          setLoaded(true);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [active, assistantId, revision]);
  async function run(body: object) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const value = await request(assistantId, body);
      if ("action" in body && body.action !== "query") {
        await load();
        setResult(null);
        if (body.action === "mapping" || body.action === "clarify")
          setNotice(t("Configuration saved.", "Configurazione salvata."));
      }
      return value;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  }
  if (!loaded && !error)
    return (
      <p role="status">
        {t("Reading configuration…", "Lettura configurazione…")}
      </p>
    );
  const selectedDatasets = data.datasets.filter(
    (dataset) => dataset.documentId === documentId,
  );
  const current =
    selectedDatasets.find((d) => d.id === sheet) ?? selectedDatasets[0];
  if (!current)
    return (
      <p role="status">
        {error ||
          t(
            "Process the file to detect its structure.",
            "Elabora il file per rilevarne la struttura.",
          )}
      </p>
    );
  const confirmed = data.datasets.filter((d) => d.mapping.confirmed);
  const choices = data.candidates.filter((c) =>
    [c.leftDataset, c.rightDataset].includes(current.id),
  );
  const links = data.relationships.filter((c) =>
    [c.leftDataset, c.rightDataset].includes(current.id),
  );
  function describe(id: string, col: string) {
    const d = data.datasets.find((d) => d.id === id);
    return [
      d?.filename,
      d?.worksheet,
      d?.columns.find((c) => c.id === col)?.name,
    ].join(" · ");
  }
  function side(first: boolean) {
    const id = first ? left : right;
    const dataset = confirmed.find((d) => d.id === id);
    const setId = first ? setLeft : setRight,
      setCol = first ? setLeftColumn : setRightColumn;
    return (
      <div className="relation-side">
        <Field
          label={
            first
              ? t("Left dataset", "Dati a sinistra")
              : t("Right dataset", "Dati a destra")
          }
        >
          <Select
            required
            value={id}
            onChange={(_, x) => {
              setId(x.value);
              setCol("");
            }}
          >
            <option value="">{t("Choose…", "Scegli…")}</option>
            {confirmed.map((d) => (
              <option
                disabled={d.id === (first ? right : left)}
                key={d.id}
                value={d.id}
              >
                {d.filename} · {d.worksheet} · {d.mapping.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label={
            first
              ? t("Left key", "Chiave sinistra")
              : t("Right key", "Chiave destra")
          }
        >
          <Select
            required
            disabled={!dataset}
            value={first ? leftColumn : rightColumn}
            onChange={(_, x) => setCol(x.value)}
          >
            <option value="">{t("Choose…", "Scegli…")}</option>
            {dataset?.columns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    );
  }
  function chooseSheet(id: string) {
    visit((old) => Array.from(new Set([...old, current.id])));
    setSheet(id);
    setError("");
    setNotice("");
    setPlan("");
    setResult(null);
    setLeft("");
    setRight("");
    setLeftColumn("");
    setRightColumn("");
  }
  return (
    <section
      className="structured-knowledge settings-page"
      aria-label={t("Structured Data Analysis", "Analisi dati strutturati")}
    >
      <h3>{t("Structured Data Analysis", "Analisi dati strutturati")}</h3>
      <p className="sheet-identity">
        <strong>{current.filename} · {current.worksheet}</strong> · {current.rowCount} {t("rows", "righe")} ·{" "}
        {current.columnCount} {t("columns", "colonne")}
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      {selectedDatasets.length > 1 && (
        <Field label={t("Worksheet", "Foglio di lavoro")}>
          {selectedDatasets.length <= 5 ? (
            <RadioGroup
              aria-label={t("Worksheet", "Foglio di lavoro")}
              value={current.id}
              disabled={busy}
              onChange={(_, x) => chooseSheet(x.value)}
              style={{
                display: "grid",
                gridTemplateColumns:
                  "repeat(auto-fit,minmax(min(185px,100%),1fr))",
              }}
            >
              {selectedDatasets.map((d) => (
                <Radio
                  key={d.id}
                  value={d.id}
                  label={
                    d.worksheet +
                    " · " +
                    (d.mapping.confirmed
                      ? t("Ready", "Pronto")
                      : t("Review", "Da verificare"))
                  }
                />
              ))}
            </RadioGroup>
          ) : (
            <Select
              disabled={busy}
              value={current.id}
              onChange={(_, x) => chooseSheet(x.value)}
            >
              {selectedDatasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.worksheet} ·{" "}
                  {d.mapping.confirmed
                    ? t("Ready", "Pronto")
                    : t("Review", "Da verificare")}
                </option>
              ))}
            </Select>
          )}{" "}
        </Field>
      )}
      {selectedDatasets.map((d) => (
        <div key={d.id} hidden={d.id !== current.id}>
          {(d.id === current.id || visited.includes(d.id)) && (
            <MappingEditor
              key={JSON.stringify(d.mapping)}
              dataset={d}
              busy={busy}
              run={run}
              linked={data.relationships.some((r) =>
                [r.leftDataset, r.rightDataset].includes(d.id),
              )}
            />
          )}
        </div>
      ))}
      <details className="relationships" key={current.id}>
        <summary>
          {t("Relationships", "Relazioni")} · {links.length}{" "}
          {t("saved", "salvate")} · {choices.length}{" "}
          {t("suggested", "suggerite")}
        </summary>
        {!current.mapping.confirmed && (
          <p>
            {t("Confirm the worksheet first.", "Conferma prima il foglio.")}
          </p>
        )}
        {choices.map((c) => (
          <div
            key={c.leftDataset + c.leftColumn + c.rightDataset + c.rightColumn}
            className="relation-choice"
          >
            <p>
              {describe(c.leftDataset, c.leftColumn)} →{" "}
              {describe(c.rightDataset, c.rightColumn)}
            </p>
            <Button
              disabled={busy}
              onClick={() => {
                setLeft(c.leftDataset);
                setLeftColumn(c.leftColumn);
                setRight(c.rightDataset);
                setRightColumn(c.rightColumn);
                setCardinality(c.cardinality);
              }}
            >
              {t("Use suggestion", "Usa suggerimento")}
            </Button>
          </div>
        ))}
        {current.mapping.confirmed && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const saved = await run({
                action: "relationship",
                value: {
                  leftDataset: left,
                  leftColumn,
                  rightDataset: right,
                  rightColumn,
                  cardinality,
                },
              });
              if (saved)
                setNotice(
                  t(
                    "Relationship saved. Unmatched rows",
                    "Relazione salvata. Righe senza corrispondenza",
                  ) +
                    " · " +
                    saved.unmatchedLeftRows,
                );
            }}
          >
            {side(true)}
            {side(false)}
            <Field label={t("Cardinality", "Cardinalità")}>
              <Select
                value={cardinality}
                onChange={(_, x) =>
                  setCardinality(x.value as Relationship["cardinality"])
                }
              >
                {Object.entries({
                  "one-to-one": "1 → 1",
                  "many-to-one": "N → 1",
                  "one-to-many": "1 → N",
                  "many-to-many": "N → N",
                }).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </Select>
            </Field>
            <p>
              {t(
                "Confirm only matching entities. Many-to-many joins can multiply totals.",
                "Conferma solo entità corrispondenti. Le relazioni molti a molti possono moltiplicare i totali.",
              )}
            </p>
            <Button
              type="submit"
              disabled={
                busy ||
                !leftColumn ||
                !rightColumn ||
                ![left, right].includes(current.id)
              }
              appearance="primary"
            >
              {t("Confirm relationship", "Conferma relazione")}
            </Button>
          </form>
        )}
        {links.map((rel) => (
          <div key={rel.id}>
            <p>
              {describe(rel.leftDataset, rel.leftColumn)} →{" "}
              {describe(rel.rightDataset, rel.rightColumn)} · {rel.cardinality}
            </p>
            <Button
              disabled={busy}
              onClick={() =>
                void run({ action: "deleteRelationship", id: rel.id })
              }
            >
              {t("Remove relationship", "Rimuovi relazione")}
            </Button>
          </div>
        ))}
      </details>
      <details className="structured-advanced" key={"advanced-" + current.id}>
        <summary>{t("Advanced Settings", "Impostazioni avanzate")}</summary>
        <Button
          disabled={busy}
          onClick={() => {
            if (
              window.confirm(
                t(
                  "Remove this dataset and its relationships? The original file is kept.",
                  "Rimuovere i dati derivati e le relazioni? Il file originale rimane invariato.",
                ),
              )
            )
              void run({ action: "deleteDataset", id: current.id });
          }}
        >
          {t("Remove dataset", "Rimuovi dati derivati")}
        </Button>
        <details>
          <summary>
            {t(
              "Query editor and downloadable results",
              "Editor di interrogazioni ed esportazione",
            )}
          </summary>
          <p>
            Use Chat for natural-language planning, or execute a validated JSON
            plan here without an AI model. No SQL or code is accepted.
          </p>
          <button
            className="button"
            onClick={() => {
              const d = current;
              if (d)
                setPlan(
                  JSON.stringify(
                    {
                      stages: [{ id: "data", datasetId: d.id, steps: [] }],
                      output: "data",
                      limit: 20,
                    },
                    null,
                    2,
                  ),
                );
            }}
          >
            {t("Load preview query", "Prepara query di esempio")}
          </button>
          <label>
            {t("Query plan", "Piano di interrogazione")}
            <textarea
              rows={12}
              maxLength={60000}
              value={plan}
              onChange={(e) => setPlan(e.target.value)}
            />
          </label>
          <button
            className="button"
            disabled={busy || !plan}
            onClick={async () => {
              try {
                const value = JSON.parse(plan);
                setResult(await run({ action: "query", value }));
              } catch {
                setError("Enter a valid JSON query plan.");
              }
            }}
          >
            {t("Run read-only query", "Esegui in sola lettura")}
          </button>
          <details>
            <summary>
              {t(
                "Dataset and relationship identifiers",
                "Identificatori di dati e relazioni",
              )}
            </summary>
            <pre>
              {JSON.stringify(
                {
                  datasets: data.datasets.map((d) => ({
                    id: d.id,
                    name: d.mapping.name,
                    columns: d.columns.map((c) => ({
                      id: c.id,
                      name: c.name,
                      type: c.type,
                    })),
                  })),
                  relationships: data.relationships,
                },
                null,
                2,
              )}
            </pre>
          </details>
          {result && (
            <>
              <p>
                {result.totalRows} result rows
                {result.truncated ? " (preview truncated)" : ""}
              </p>
              <div className="structured-scroll">
                <table>
                  <thead>
                    <tr>
                      {result.columns.map((c) => (
                        <th key={c.id}>{c.id}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((row, i) => (
                      <tr key={i}>
                        {result.columns.map((c) => (
                          <td key={c.id}>{String(row[c.id] ?? "∅")}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button
                className="button"
                onClick={() => {
                  const url = URL.createObjectURL(
                    new Blob([JSON.stringify(result, null, 2)], {
                      type: "application/json",
                    }),
                  );
                  const a = document.createElement("a");
                  a.href = url;
                  a.download = "structured-analysis.json";
                  a.click();
                  setTimeout(() => URL.revokeObjectURL(url), 1000);
                }}
              >
                {t(
                  "Download result and evidence",
                  "Scarica risultato ed evidenze",
                )}
              </button>
              <pre>{JSON.stringify(result.warnings, null, 2)}</pre>
            </>
          )}
        </details>
      </details>
    </section>
  );
}

function MappingEditor({
  dataset: d,
  busy,
  run,
  linked,
}: {
  dataset: Inspection;
  busy: boolean;
  run: (body: object) => Promise<unknown>;
  linked: boolean;
}) {
  const t = useText();
  const [mapping, set] = useState(d.mapping);
  const [page, setPage] = useState(0);
  const [accept, ack] = useState(false);
  const changed = mapping.headerRow !== d.mapping.headerRow;
  const dirty = JSON.stringify(mapping) !== JSON.stringify(d.mapping);
  const headerQuestion = d.questions.some((q) => q.kind === "header");
  const formulaQuestion = d.questions.some((q) => q.kind === "formula");
  const maxRow = Math.min(50000, d.rowCount + d.mapping.headerRow);
  const [message, notify] = useState("");
  const clarify = async (
    kind: string,
    value: string | number,
    column?: string,
  ) => {
    if (
      await run({ action: "clarify", id: d.id, value: { kind, value, column } })
    )
      notify(t("Answer saved.", "Risposta salvata."));
  };
  const patch = (values: Partial<Mapping>) => {
    set({ ...mapping, ...values });
    notify("");
  };
  const submit = async (infer = false) => {
    if (
      linked &&
      !window.confirm(
        t(
          "Saving removes the existing relationships for review. Continue?",
          "Il salvataggio rimuove le relazioni da verificare. Continuare?",
        ),
      )
    )
      return;
    if (infer && headerQuestion) {
      await clarify("header", mapping.headerRow);
      return;
    }
    const value = infer
      ? {
          ...mapping,
          types: {},
          headerReviewed: true,
          reviewedColumns: [],
          dateFormats: {},
          confirmed: false,
        }
      : { ...mapping, confirmed: true };
    if (await run({ action: "mapping", id: d.id, value }))
      notify(t("Mapping saved.", "Configurazione salvata."));
  };
  return (
    <fieldset disabled={busy} className="mapping-editor">
      <p role="status">
        {d.mapping.confirmed
          ? t("Ready for analysis", "Pronto per l’analisi")
          : t("Review before analysis", "Verifica prima dell’analisi")}
      </p>
      <CapabilitySwitch
        label={t("Header row", "Riga di intestazione")}
        hint={
          t("Current setting", "Configurazione corrente") +
          " · " +
          (d.mapping.headerRow || t("No header", "Nessuna intestazione"))
        }
        checked={mapping.headerRow > 0}
        disabled={busy || !maxRow}
        onChange={(v) => patch({ headerRow: v ? d.mapping.headerRow || 1 : 0 })}
      />
      {mapping.headerRow > 0 && (
        <SettingsRow
          label={t("Column names row", "Riga dei nomi")}
          htmlFor={"header-" + d.id}
        >
          <SpinButton
            id={"header-" + d.id}
            min={1}
            max={maxRow}
            value={mapping.headerRow}
            onChange={(_, x) => {
              const n = Number(x.value ?? x.displayValue);
              if (Number.isInteger(n) && n >= 1 && n <= maxRow)
                patch({ headerRow: n });
            }}
          />
        </SettingsRow>
      )}
      {(changed || headerQuestion) && (
        <>
          <p>
            {t(
              "Recheck column names and types after changing the header.",
              "Verifica nomi e tipi dopo la modifica dell’intestazione.",
            )}
          </p>
          <Button onClick={() => void submit(true)}>
            {t(
              "Apply header and infer types",
              "Applica intestazione e rileva tipi",
            )}
          </Button>
        </>
      )}
      {!changed && !headerQuestion && (
        <>
          {d.questions.map((q, i) => {
            const name = d.columns.find((c) => c.id === q.column)?.name;
            if (q.kind === "formula" || q.kind === "header") return null;
            if (q.kind === "empty")
              return (
                <p key={i}>
                  {t(
                    "Correct empty records or Excel errors in the file and import again.",
                    "Correggi i dati mancanti o gli errori Excel e importa di nuovo.",
                  )}
                </p>
              );
            return (
              <div key={i} className="clarify-choice">
                <strong>{name}</strong>
                <p>
                  {q.kind === "date"
                    ? t("Choose the date order.", "Scegli l’ordine della data.")
                    : t(
                        "Mixed values detected. Keep as text or correct the column type.",
                        "Valori misti. Mantieni come testo o correggi il tipo.",
                      )}
                </p>
                <div className="button-row">
                  {q.kind === "date" && (
                    <>
                      <Button
                        disabled={dirty}
                        onClick={() => void clarify("date", "DMY", q.column)}
                      >
                        {t("Day / month / year", "Giorno / mese / anno")}
                      </Button>
                      <Button
                        disabled={dirty}
                        onClick={() => void clarify("date", "MDY", q.column)}
                      >
                        {t("Month / day / year", "Mese / giorno / anno")}
                      </Button>
                    </>
                  )}
                  <Button
                    disabled={dirty}
                    onClick={() => void clarify(q.kind, "text", q.column)}
                  >
                    {t("Keep as text", "Mantieni testo")}
                  </Button>
                </div>
              </div>
            );
          })}
          {d.formulas > 0 && (
            <div className="clarify-choice">
              <strong>
                {t("Formula results", "Risultati formule")} · {d.formulas}
              </strong>
              <p>
                {t(
                  "Formulas are never executed. Saved results may be stale.",
                  "Le formule non vengono eseguite. I risultati salvati possono essere obsoleti.",
                )}
              </p>
              {d.missingCached > 0 ? (
                <p>
                  {t(
                    "Missing results. Recalculate, save and import again.",
                    "Risultati mancanti. Ricalcola, salva e importa di nuovo.",
                  )}
                </p>
              ) : (
                <>
                  <Checkbox
                    label={t(
                      "I accept the risk of stale results",
                      "Accetto il rischio di risultati obsoleti",
                    )}
                    checked={
                      formulaQuestion ? accept : mapping.useCachedFormulas
                    }
                    onChange={(_, x) =>
                      formulaQuestion
                        ? ack(x.checked === true)
                        : patch({ useCachedFormulas: x.checked === true })
                    }
                  />
                  {formulaQuestion && (
                    <Button
                      disabled={!accept || dirty}
                      onClick={() => void clarify("formula", "accept")}
                    >
                      {t(
                        "Use saved formula results",
                        "Usa i risultati salvati",
                      )}
                    </Button>
                  )}
                </>
              )}
            </div>
          )}
          <details className="column-options">
            <summary>
              {t("Column types and partitions", "Tipi e partizioni")} ·{" "}
              {d.columnCount}
            </summary>
            <p>
              {t(
                "Text preserves leading zeros. Partition by currency or unit to keep totals separate.",
                "Il testo conserva gli zeri iniziali. Separa i totali per valuta o unità.",
              )}
            </p>
            {d.columns.slice(page * 6, page * 6 + 6).map((c) => (
              <div key={c.id} className="column-choice">
                <div>
                  <strong>{c.name}</strong>
                  <p>
                    {t("Missing", "Mancanti")} {c.missing} ·{" "}
                    {t("Invalid", "Non validi")} {c.invalid} ·{" "}
                    {t("Distinct", "Distinti")} {c.distinct}
                  </p>
                </div>
                <Select
                  aria-label={t("Type for ", "Tipo di ") + c.name}
                  value={mapping.types[c.id] ?? c.type}
                  onChange={(_, x) =>
                    patch({
                      types: {
                        ...mapping.types,
                        [c.id]: x.value as ColumnType,
                      },
                    })
                  }
                >
                  {Object.entries({
                    text: t("Text", "Testo"),
                    number: t("Number", "Numero"),
                    date: t("Date", "Data"),
                    boolean: t("Boolean", "Booleano"),
                  }).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </Select>
                <Switch
                  label={t("Partition", "Partizione")}
                  aria-label={t("Partition ", "Partizione ") + c.name}
                  disabled={busy || isPartitionName(c.name)}
                  checked={mapping.partitionColumns.includes(c.id)}
                  onChange={(_, x) =>
                    patch({
                      partitionColumns: x.checked
                        ? [...mapping.partitionColumns, c.id]
                        : mapping.partitionColumns.filter((id) => id !== c.id),
                    })
                  }
                />
              </div>
            ))}
            {d.columns.length > 6 && (
              <div className="button-row">
                <Button disabled={!page} onClick={() => setPage(page - 1)}>
                  {t("Previous", "Precedenti")}
                </Button>
                <Button
                  disabled={(page + 1) * 6 >= d.columns.length}
                  onClick={() => setPage(page + 1)}
                >
                  {t("Next", "Successive")}
                </Button>
              </div>
            )}
          </details>
          <details>
            <summary>
              {t("Dataset name and checks", "Nome e controlli")}
            </summary>
            <label>
              {t("Dataset name", "Nome dei dati")}
              <input
                value={mapping.name}
                required
                maxLength={100}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </label>
            {d.warnings.map((w, i) => (
              <p key={i}>{w}</p>
            ))}
          </details>
        </>
      )}
      {linked && (
        <p>
          {t(
            "Saving removes relationships for review.",
            "Salvando dovrai ricreare le relazioni.",
          )}
        </p>
      )}
      <div className="settings-actions">
        <span role="status" className="save-status">
          {busy
            ? t("Saving…", "Salvataggio…")
            : dirty
              ? t("Unsaved changes", "Modifiche da salvare")
              : message}
        </span>
        <Button
          disabled={!dirty && !accept}
          onClick={() => {
            set(d.mapping);
            ack(false);
            notify("");
          }}
        >
          {t("Cancel", "Annulla")}
        </Button>
        <Button
          appearance="primary"
          disabled={
            !mapping.name.trim() ||
            changed ||
            headerQuestion ||
            d.questions.some((q) => q.kind === "empty" || q.kind === "date") ||
            !!d.missingCached ||
            (formulaQuestion && accept)
          }
          onClick={() => void submit()}
        >
          {t("Confirm mapping", "Conferma configurazione")}
        </Button>
      </div>
    </fieldset>
  );
}
