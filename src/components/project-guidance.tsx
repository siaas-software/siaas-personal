"use client";
import { ResourcePicker, SaveStatus } from "./settings-controls";
import { useEffect, useState } from "react";

export function ProjectGuidance({
  projectId,
  italian,
}: {
  projectId: string;
  italian: boolean;
}) {
  const base = "/api/projects/" + projectId;
  const [actions, setActions] = useState<{ id: string; name: string }[]>([]);
  const [suggestions, setSuggestions] = useState<
    { name: string; id: string | null }[]
  >([]);
  const [ids, setIds] = useState<string[]>([]);
  const [original, setOriginal] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [ready, setReady] = useState(false);
  const [preview, setPreview] = useState("");
  const [message, setMessage] = useState("");
  const error = italian ? "Operazione non riuscita." : "Operation failed.";
  useEffect(() => {
    const c = new AbortController();
    async function load() {
      const response = await fetch(base + "/actions", { signal: c.signal });
      if (!response.ok) throw new Error();
      const data = await response.json();
      setActions(data.available);
      setSuggestions(data.suggestions);
      setIds(data.selected);
      setOriginal(data.selected);
      setReady(true);
    }
    void load().catch(() => {
      if (!c.signal.aborted) setMessage(error);
    });
    return () => c.abort();
  }, [base, error]);
  async function save() {
    const response = await fetch(base + "/actions", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    });
    if (!response.ok) throw new Error();
    setOriginal(ids);
    setPreview("");
    setMessage(
      italian ? "Azioni collegate aggiornate." : "Linked Actions saved.",
    );
  }
  async function show() {
    const response = await fetch(base + "/agents-md", { cache: "no-store" });
    if (!response.ok) throw new Error();
    setPreview((await response.json()).markdown);
  }
  return (
    <section>
      <fieldset disabled={!ready || saving}>
        <legend>
          {italian ? "Azioni collegate al progetto" : "Project Actions"}
        </legend>
        {suggestions.length > 0 && (
          <details open>
            <summary>
              {italian
                ? "Azioni proposte dal template"
                : "Template Action requests"}
            </summary>
            {suggestions.map((s, i) => (
              <p key={i}>
                {s.name}{" "}
                {s.id ? (
                  <button
                    type="button"
                    onClick={() => {
                      setMessage("");
                      setIds((old) => [...new Set([...old, s.id!])]);
                    }}
                  >
                    {italian ? "Seleziona" : "Select"}
                  </button>
                ) : italian ? (
                  "Non disponibile"
                ) : (
                  "Unavailable"
                )}
              </p>
            ))}
          </details>
        )}
        <ResourcePicker
          switches
          items={actions}
          selected={ids}
          onChange={(next) => {
            setIds(next);
            setMessage("");
          }}
        />
        <SaveStatus
          italian={italian}
          busy={saving}
          dirty={
            ids.length !== original.length ||
            ids.some((id) => !original.includes(id))
          }
        />
        <button
          type="button"
          disabled={
            !ready ||
            (ids.length === original.length &&
              ids.every((id) => original.includes(id)))
          }
          onClick={() => {
            setIds(original);
            setMessage("");
          }}
        >
          {italian ? "Annulla" : "Cancel"}
        </button>
        <button
          type="button"
          disabled={!ready}
          onClick={() => {
            setSaving(true);
            void save()
              .catch(() => setMessage(error))
              .finally(() => setSaving(false));
          }}
        >
          {italian ? "Salva azioni" : "Save Actions"}
        </button>
      </fieldset>
      <button
        type="button"
        onClick={() => void show().catch(() => setMessage(error))}
      >
        {italian ? "Visualizza AGENTS.md" : "Preview AGENTS.md"}
      </button>
      {preview && (
        <>
          <textarea aria-label="AGENTS.md" readOnly value={preview} rows={10} />
          <button
            type="button"
            onClick={() =>
              void navigator.clipboard.writeText(preview).then(
                () => setMessage(italian ? "Copiato." : "Copied."),
                () => setMessage(error),
              )
            }
          >
            {italian ? "Copia" : "Copy"}
          </button>
        </>
      )}
      <p role="status">{message}</p>
    </section>
  );
}
