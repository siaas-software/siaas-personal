"use client";
import { Select } from "@fluentui/react-components";
import { useEffect, useRef, useState } from "react";
import { SettingsRow, SettingsSection } from "./settings-controls";
import { Button } from "@fluentui/react-components";
import type { LicenseDocument } from "@/lib/licenses";
import { useInterfaceLanguage } from "./interface-language";

export function AboutSettings({ version }: { version?: string }) {
  const italian = useInterfaceLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [documents, setDocuments] = useState<LicenseDocument[]>([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const current = documents.find((document) => document.id === selected);

  useEffect(() => {
    if (selected && !dialog.current?.open) dialog.current?.showModal();
    else if (!selected) dialog.current?.close();
  }, [selected]);

  async function openDocument(id: string) {
    setSelected(id);
    if (documents.length) return;
    setError("");
    setLoading(true);
    try {
      const response = await fetch("/api/licenses", { cache: "no-store" });
      if (!response.ok) throw new Error("License files unavailable");
      setDocuments(await response.json());
    } catch {
      setError(
        italian
          ? "Impossibile leggere le licenze locali. Riprova o ripara l’installazione."
          : "Unable to read local license files. Retry or repair the installation.",
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <section
      className="panel settings-panel about-settings"
      aria-labelledby="about-title"
    >
      <h2 id="about-title">{italian ? "Informazioni" : "About"}</h2>
      <SettingsRow
        label="SIAAS Personal"
        hint={
          italian
            ? "Software locale con intelligenza artificiale opzionale."
            : "Local-first software with optional AI."
        }
      >
        <span>
          {italian ? "Versione" : "Version"} {version || "…"}
        </span>
      </SettingsRow>
      <SettingsSection
        title={italian ? "Open source e licenze" : "Open Source & Licenses"}
      >
        <SettingsRow
          label={italian ? "Licenza MIT" : "MIT license"}
          hint="SIAAS Personal"
        >
          <Button onClick={() => void openDocument("siaas")}>
            {italian ? "Visualizza licenza" : "View License"}
            <span className="sr-only"> — SIAAS Personal</span>
          </Button>
        </SettingsRow>
        <SettingsRow
          label={
            italian ? "Componenti di terze parti" : "Third-party components"
          }
          hint={
            italian
              ? "Gli avvisi offline includono Fluent UI, Griffel, caratteri locali e icone."
              : "Offline notices include Fluent UI, Griffel, local fonts and icons."
          }
        >
          <Button onClick={() => void openDocument("notices")}>
            {italian
              ? "Visualizza avvisi di terze parti"
              : "View Third-Party Notices"}
          </Button>
        </SettingsRow>
        <SettingsRow
          label={italian ? "Codice sorgente" : "Source code"}
          hint={
            italian
              ? "Si apre nel browser e richiede Internet."
              : "Opens in your browser and requires Internet."
          }
        >
          <a
            className="button compact"
            href="https://github.com/siaas-software/siaas-personal"
            target="_blank"
            rel="noopener noreferrer"
            aria-label={
              italian ? "GitHub (browser esterno)" : "GitHub (external browser)"
            }
          >
            GitHub ↗
          </a>
        </SettingsRow>
      </SettingsSection>
      <p className="settings-hint">
        {italian
          ? "SIAAS Personal è un progetto indipendente, non ufficialmente affiliato né approvato dai progetti di terze parti."
          : "SIAAS Personal is an independent project and is not officially affiliated with or endorsed by third-party projects."}
      </p>
      <dialog
        ref={dialog}
        className="license-dialog"
        aria-labelledby="license-dialog-title"
        onClose={() => setSelected(null)}
      >
        <div className="license-dialog-header">
          <h3 id="license-dialog-title">
            {italian ? "Licenze e avvisi" : "Licenses & Notices"}
          </h3>
          <button
            autoFocus
            className="button compact"
            onClick={() => setSelected(null)}
          >
            {italian ? "Chiudi" : "Close"}
          </button>
        </div>
        {loading && (
          <p role="status">
            {italian ? "Lettura dei file locali…" : "Reading local files…"}
          </p>
        )}
        {error && (
          <div role="alert">
            <p>{error}</p>
            <button
              className="button"
              onClick={() => void openDocument(selected || "notices")}
            >
              {italian ? "Riprova" : "Retry"}
            </button>
          </div>
        )}
        {!!documents.length && (
          <>
            <label className="license-document-select">
              {italian ? "Documento" : "Document"}
              <Select
                value={selected || "notices"}
                onChange={(event) => setSelected(event.target.value)}
              >
                {documents.map((document) => (
                  <option key={document.id} value={document.id}>
                    {document.title}
                  </option>
                ))}
              </Select>
            </label>
            <h4>{current?.title}</h4>
            <pre className="license-text" tabIndex={0}>
              {current?.content}
            </pre>
          </>
        )}
      </dialog>
    </section>
  );
}
