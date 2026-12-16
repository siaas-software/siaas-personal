"use client";
import { Select } from "@fluentui/react-components";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { CapabilitySwitch } from "./settings-controls";
import { RightPanel } from "./workspace-layout";
import { Button, Switch } from "@fluentui/react-components";
import {
  BookOpenText,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Zap,
} from "lucide-react";
import type { DocumentRecord } from "@/lib/catalog";

type Folder = {
  id: string;
  path: string;
  recursive: boolean;
  status: string;
  document_count: number;
  enabled?: boolean;
};
type Target = { kind: "document" | "folder"; id: string };
type Selection =
  { kind: "document"; id: string } | { kind: "folder"; folder: Folder };
const shortcutContainer = createContext<HTMLDivElement | null>(null);
export function WorkbenchShortcuts({ children }: { children: ReactNode }) {
  const host = useContext(shortcutContainer);
  return host && createPortal(children, host);
}

export function AssistantWorkbench({
  italian,
  documents,
  desktop,
  knowledge,
  children,
  structured,
  openDocument,
  changeUse,
}: {
  italian: boolean;
  documents: DocumentRecord[];
  desktop: boolean;
  knowledge: (
    inspect: (doc: DocumentRecord) => void,
    inspectFolder: (folder: Folder) => void,
    useControl: (target: Target, title: string, enabled: boolean) => ReactNode,
  ) => ReactNode;
  children: ReactNode;
  structured: (documentId: string, active: boolean) => ReactNode;
  openDocument: (doc: DocumentRecord) => void;
  changeUse: (targets: Target[], enabled: boolean) => Promise<void>;
}) {
  const t = (en: string, it: string) => (italian ? it : en);
  const [knowledgeOpen, setKnowledgeOpen] = useState(true);
  useEffect(() => {
    if (window.matchMedia("(max-width: 719px)").matches)
      setKnowledgeOpen(false);
  }, []);
  const [panel, setPanel] = useState<"shortcuts" | "inspector" | null>(null);
  const [selected, setSelected] = useState<Selection | null>(null);
  const [configured, setConfigured] = useState<string | null>(null);
  const [showConfig, setShowConfig] = useState(false);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [type, setType] = useState("all");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const doc =
    selected?.kind === "document"
      ? documents.find((d) => d.id === selected.id)
      : undefined;
  const folder = selected?.kind === "folder" ? selected.folder : undefined;
  const knowledgeTitle = t("Knowledge Base", "Base di conoscenza");
  const shortcutsOpen = panel === "shortcuts";
  const shortcuts = t("Shortcuts", "Scorciatoie");
  const inspector = t("Resource Inspector", "Ispettore risorse");
  const matches = documents.filter(
    (d) => type === "all" || (d.source_url ? "website" : d.kind) === type,
  );
  function open(next: "shortcuts" | "inspector") {
    if (document.activeElement instanceof HTMLElement)
      trigger.current = document.activeElement;
    setError("");
    setPanel(next);
  }
  function close() {
    setPanel(null);
    trigger.current?.focus();
  }
  useEffect(() => {
    if (panel) heading.current?.focus();
  }, [panel]);
  function inspect(selection: Selection) {
    setSelected(selection);
    setShowConfig(false);
    open("inspector");
  }
  async function apply(targets: Target[], enabled: boolean) {
    if (saving || !targets.length) return;
    setSaving(true);
    setError("");
    try {
      await changeUse(targets, enabled);
      if (
        folder &&
        targets.some((x) => x.kind === "folder" && x.id === folder.id)
      )
        setSelected((old) =>
          old?.kind === "folder" && old.folder.id === folder.id
            ? { kind: "folder", folder: { ...folder, enabled } }
            : old,
        );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }
  return (
    <shortcutContainer.Provider value={host}>
      <div
        className="assistant-workbench ds-workbench"
        data-panel={panel || "closed"}
        data-config={panel === "inspector" && showConfig}
        data-knowledge={knowledgeOpen ? "open" : "closed"}
      >
        <div className="ds-knowledge">
          <div className="ds-rail-header">
            <span>
              <BookOpenText size={18} aria-hidden="true" />
              {knowledgeTitle}
            </span>
            <Button
              appearance="subtle"
              aria-label={knowledgeTitle}
              title={
                knowledgeOpen
                  ? t("Collapse Knowledge Base", "Comprimi base di conoscenza")
                  : t("Expand Knowledge Base", "Espandi base di conoscenza")
              }
              aria-expanded={knowledgeOpen}
              aria-controls="assistant-knowledge"
              icon={
                knowledgeOpen ? (
                  <PanelLeftClose size={19} />
                ) : (
                  <PanelLeftOpen size={19} />
                )
              }
              onClick={() => setKnowledgeOpen((value) => !value)}
            />
          </div>
          <div id="assistant-knowledge" hidden={!knowledgeOpen}>
            {desktop && (
              <p className="source-help">
                {t(
                  "Switches apply to new replies immediately.",
                  "Gli interruttori agiscono subito sulle nuove risposte.",
                )}
              </p>
            )}
            {desktop && documents.length > 0 && (
              <details className="ds-bulk">
                <summary>
                  {t("Manage use in chat", "Gestisci uso in chat")}
                </summary>
                <label>
                  {t("Resource type", "Tipo di risorsa")}
                  <Select
                    value={type}
                    onChange={(e) => setType(e.target.value)}
                  >
                    <option value="all">
                      {t(
                        "All documents and websites",
                        "Tutti i documenti e siti",
                      )}
                    </option>
                    {Array.from(
                      new Set(
                        documents.map((d) =>
                          d.source_url ? "website" : d.kind,
                        ),
                      ),
                    )
                      .sort()
                      .map((k) => (
                        <option key={k} value={k}>
                          {k}
                        </option>
                      ))}
                  </Select>
                </label>
                <div className="button-row">
                  {[true, false].map((enabled) => (
                    <button
                      type="button"
                      className="button compact"
                      key={String(enabled)}
                      disabled={saving || !matches.length}
                      onClick={() =>
                        void apply(
                          matches.map((d) => ({ kind: "document", id: d.id })),
                          enabled,
                        )
                      }
                    >
                      {enabled
                        ? t("Enable", "Attiva")
                        : t("Disable", "Disattiva")}{" "}
                      ({matches.length})
                    </button>
                  ))}
                </div>
              </details>
            )}
            {knowledge(
              (d) => inspect({ kind: "document", id: d.id }),
              (f) => inspect({ kind: "folder", folder: f }),
              (target, title, enabled) => (
                <Switch
                  className="source-switch"
                  disabled={saving}
                  aria-label={t("Use in chat · ", "Usa in chat · ") + title}
                  checked={enabled}
                  onChange={(_, x) => void apply([target], x.checked)}
                />
              ),
            )}
          </div>
          <div className="ds-rail-header">
            <span>
              <Zap size={18} aria-hidden="true" />
              {shortcuts}
            </span>
            <Button
              appearance="subtle"
              aria-label={shortcuts}
              title={
                shortcutsOpen
                  ? t("Close Shortcuts", "Chiudi scorciatoie")
                  : t("Open Shortcuts", "Apri scorciatoie")
              }
              aria-controls="assistant-context"
              aria-expanded={shortcutsOpen}
              icon={
                shortcutsOpen ? (
                  <PanelRightClose size={19} />
                ) : (
                  <PanelRightOpen size={19} />
                )
              }
              onClick={() => (shortcutsOpen ? close() : open("shortcuts"))}
            />
          </div>
          {error && <p role="alert">{error}</p>}
        </div>
        {children}
        <RightPanel
          italian={italian}
          open={!!panel}
          close={close}
          heading={heading}
          title={panel === "shortcuts" ? shortcuts : inspector}
        >
          <div className="button-row">
            <button
              className="button compact"
              aria-pressed={panel === "shortcuts"}
              onClick={() => setPanel("shortcuts")}
            >
              {shortcuts}
            </button>
            <button
              className="button compact"
              aria-pressed={panel === "inspector"}
              onClick={() => setPanel("inspector")}
            >
              {inspector}
            </button>
          </div>
          <div hidden={panel !== "shortcuts"} ref={setHost} />
          <div hidden={panel !== "inspector"} className="inspector-info">
            {doc || folder ? (
              <>
                <h3>
                  {doc?.title ??
                    folder?.path.split(/[/\\]/).filter(Boolean).at(-1)}
                </h3>
                <div hidden={showConfig}>
                  <dl>
                    <dt>{t("Type", "Tipo")}</dt>
                    <dd>
                      {folder
                        ? t("Linked folder", "Cartella collegata")
                        : doc?.source_url
                          ? t("Website", "Sito web")
                          : doc?.kind.toUpperCase()}
                    </dd>
                    <dt>{t("Status", "Stato")}</dt>
                    <dd>
                      {doc
                        ? {
                            ready: t("Ready", "Pronto"),
                            queued: t("Queued", "In coda"),
                            processing: t("Indexing", "Indicizzazione"),
                            error: t("Retry needed", "Da riprovare"),
                          }[doc.status]
                        : folder?.status}
                    </dd>
                    {doc && (
                      <>
                        <dt>{t("Added", "Aggiunto")}</dt>
                        <dd>
                          {new Date(doc.created_at).toLocaleDateString(
                            italian ? "it-IT" : "en-US",
                          )}{" "}
                          · {Math.max(1, Math.round(doc.byte_size / 1024))} KB
                          {doc.chunk_count > 0 && (
                            <>
                              {" "}
                              · {doc.chunk_count} {t("passages", "passaggi")}
                            </>
                          )}
                        </dd>
                      </>
                    )}
                    {doc?.source_url && (
                      <>
                        <dt>URL</dt>
                        <dd>{doc.source_url}</dd>
                      </>
                    )}
                    {folder && (
                      <>
                        <dt>{t("Documents", "Documenti")}</dt>
                        <dd>{folder.document_count}</dd>
                      </>
                    )}
                  </dl>
                  {doc && (doc.relative_path || doc.storage_path) && (
                    <details key={doc.id}>
                      <summary>{t("Location", "Percorso")}</summary>
                      {doc.relative_path || doc.storage_path}
                    </details>
                  )}
                  {desktop && (
                    <CapabilitySwitch
                      label={t("Use in chat", "Usa in chat")}
                      hint={
                        saving
                          ? t("Saving…", "Salvataggio…")
                          : t(
                              "Applies immediately to new responses.",
                              "Si applica subito alle nuove risposte.",
                            )
                      }
                      disabled={saving}
                      checked={
                        doc
                          ? (doc.chat_preference ?? doc.enabled) !== false
                          : folder?.enabled !== false
                      }
                      onChange={(enabled) =>
                        void apply(
                          [
                            doc
                              ? { kind: "document", id: doc.id }
                              : { kind: "folder", id: folder!.id },
                          ],
                          enabled,
                        )
                      }
                    />
                  )}
                  {doc?.source_id &&
                    doc.chat_preference &&
                    doc.enabled === false && (
                      <p>
                        {t(
                          "Disabled by the linked folder.",
                          "Disattivato dalla cartella collegata.",
                        )}
                      </p>
                    )}
                  {doc && (
                    <button
                      className="button"
                      onClick={() => openDocument(doc)}
                    >
                      {doc.source_url || doc.kind === "text"
                        ? t("Read saved text", "Leggi testo salvato")
                        : t("Open file", "Apri file")}
                    </button>
                  )}
                  {doc?.source_url && (
                    <a
                      className="button"
                      target="_blank"
                      rel="noreferrer"
                      href={doc.source_url}
                    >
                      {t("Open website", "Apri sito")}
                    </a>
                  )}
                  {folder && (
                    <button
                      className="button"
                      onClick={() =>
                        void window.siaasDesktop
                          ?.openKnowledgeFolder(folder.path)
                          .catch((e: Error) => setError(e.message))
                      }
                    >
                      {t("Open folder", "Apri cartella")}
                    </button>
                  )}
                </div>
                {doc && ["xlsx", "csv"].includes(doc.kind) && (
                  <button
                    className="button"
                    aria-expanded={showConfig}
                    onClick={() => {
                      setConfigured(doc.id);
                      setShowConfig(!showConfig);
                      if (!showConfig)
                        requestAnimationFrame(() => {
                          const el =
                            document.getElementById("assistant-context");
                          if (el) el.scrollTop = 0;
                        });
                    }}
                  >
                    {showConfig
                      ? t("Back to resource", "Torna alla risorsa")
                      : t("Data configuration", "Configurazione dati")}
                  </button>
                )}
              </>
            ) : (
              <p>
                {t(
                  "Select a knowledge resource.",
                  "Seleziona una risorsa dalla base di conoscenza.",
                )}
              </p>
            )}
            <div hidden={!showConfig}>
              {configured &&
                structured(
                  configured,
                  panel === "inspector" && showConfig && doc?.id === configured,
                )}
            </div>
          </div>
        </RightPanel>
      </div>
    </shortcutContainer.Provider>
  );
}
