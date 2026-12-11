"use client";

import { Check, LoaderCircle } from "lucide-react";
import { DEFAULT_MODEL, MODELS, type Assistant } from "@/lib/catalog";
import { ResearchSettingsFields } from "./research-settings";

export default function AssistantForm({
  initial,
  showModel = true,
  preview = false,
  busy,
  onSubmit,
}: {
  initial?: Assistant;
  showModel?: boolean;
  preview?: boolean;
  busy: boolean;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
}) {
  return (
    <form onSubmit={onSubmit}>
      <label>
        Assistant name
        <input
          name="name"
          defaultValue={initial?.name ?? ""}
          placeholder="Es. Supporto clienti"
          required
          maxLength={80}
          autoFocus={!initial}
        />
      </label>
      <label>
        Description
        <input
          name="description"
          defaultValue={initial?.description ?? ""}
          placeholder="What does this assistant do?"
          maxLength={300}
        />
      </label>
      {showModel && (
        <label>
          Model
          <select
            aria-label="Model"
            name="model_id"
            defaultValue={
              initial && !MODELS.some((m) => m.id === initial.model_id)
                ? ""
                : (initial?.model_id ?? DEFAULT_MODEL)
            }
            required
          >
            <option value="" disabled>
              Choose an Ollama model
            </option>
            {MODELS.map((m) => (
              <option value={m.id} key={m.id}>
                {m.name} · {m.provider}
              </option>
            ))}
          </select>
          <span className="field-help">
            {preview
              ? "Local model preference. Models do not run in this online demo."
              : "Change it without reimporting documents. Download the model in Ollama before using it; chat runs on this PC."}
          </span>
        </label>
      )}
      <label>
        Instructions
        <textarea
          name="instructions"
          defaultValue={initial?.instructions ?? ""}
          rows={4}
          maxLength={6000}
          placeholder="Es. Rispondi in modo conciso e professionale. Spiega i termini tecnici."
        />
        <span className="field-help">
          Responses use enabled sources. Instructions are limited to the
          selected mode’s capacity.
        </span>
      </label>
      {!showModel && <ResearchSettingsFields initial={initial?.research} />}
      <button className="button primary" disabled={busy}>
        {busy ? (
          <LoaderCircle className="spin" size={17} />
        ) : (
          <Check size={17} />
        )}{" "}
        {initial ? "Save settings" : "Create assistant"}
      </button>
    </form>
  );
}
