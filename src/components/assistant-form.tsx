"use client";
import { Select, Switch } from "@fluentui/react-components";

import { useState, useEffect } from "react";
import { Button, Input, Textarea } from "@fluentui/react-components";
import { SettingsRow, SaveStatus } from "./settings-controls";
import { ExecutionControl } from "./execution-controls";
import { SettingsLayout } from "./settings-sections";
import { useInterfaceLanguage } from "./interface-language";
import { Check, LoaderCircle } from "lucide-react";
import { DEFAULT_MODEL, MODELS, type Assistant } from "@/lib/catalog";
import { ResearchSettingsFields } from "./research-settings";

export default function AssistantForm({
  initial,
  showModel = true,
  preview = false,
  busy,
  onSubmit,
  onEdit,
}: {
  initial?: Assistant;
  showModel?: boolean;
  preview?: boolean;
  busy: boolean;
  onEdit?: () => void;
  onSubmit: (e: React.FormEvent<HTMLFormElement>) => void;
}) {
  const italian = useInterfaceLanguage();
  const t = (en: string, it: string) => (italian ? it : en);
  const [reset, setReset] = useState(0);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    setDirty(false);
  }, [initial]);
  function edit() {
    setDirty(true);
    onEdit?.();
  }
  if (initial && !showModel) {
    return (
      <form
        className="assistant-editor"
        key={reset}
        onSubmit={onSubmit}
        onChange={edit}
      >
        <SettingsLayout
          italian={italian}
          sections={[
            {
              id: "research",
              label: t("Sources", "Fonti"),
              content: (
                <section className="panel settings-panel">
                  <h2>{t("Configure assistant", "Configura assistente")}</h2>
                  <fieldset disabled={busy}>
                    <SettingsRow
                      label={t("Conversation memory", "Memoria delle conversazioni")}
                      hint={t(
                        "Use eligible excerpts from earlier chats in plain model replies. Private unless you share a conversation. Tool calls never use recall.",
                        "Usa estratti idonei delle chat precedenti nelle risposte del modello senza strumenti. Le chat restano private finché non le condividi.",
                      )}
                    >
                      <Switch name="recall_enabled" defaultChecked={initial.recall_enabled === true}
                        label={t("Recall past chats", "Ricorda le chat precedenti")} />
                    </SettingsRow>
                    <ResearchSettingsFields
                      initial={initial.research}
                      onEdit={edit}
                    />
                  </fieldset>
                </section>
              ),
            },
            {
              id: "profile",
              label: t("Profile and instructions", "Profilo e istruzioni"),
              content: (
                <section className="panel settings-panel">
                  <h2>
                    {t("Profile and instructions", "Profilo e istruzioni")}
                  </h2>
                  <fieldset disabled={busy}>
                    <SettingsRow
                      label={t("Assistant name", "Nome assistente")}
                      htmlFor="assistant-name"
                    >
                      <Input
                        id="assistant-name"
                        name="name"
                        defaultValue={initial.name}
                        required
                        maxLength={80}
                      />
                    </SettingsRow>
                    <SettingsRow
                      label={t("Description", "Descrizione")}
                      htmlFor="assistant-description"
                    >
                      <Input
                        id="assistant-description"
                        name="description"
                        defaultValue={initial.description}
                        maxLength={300}
                      />
                    </SettingsRow>
                    <ExecutionControl assistantId={initial.id} />
                    <SettingsRow
                      label={t("Instructions", "Istruzioni")}
                      htmlFor="assistant-instructions"
                      hint={t(
                        "Responses use enabled sources.",
                        "Le risposte usano le fonti attive.",
                      )}
                    >
                      <Textarea
                        id="assistant-instructions"
                        name="instructions"
                        defaultValue={initial.instructions}
                        rows={3}
                        resize="vertical"
                        maxLength={6000}
                      />
                    </SettingsRow>
                  </fieldset>
                </section>
              ),
            },
          ]}
          footer={
            <div className="settings-actions">
              <SaveStatus busy={busy} dirty={dirty} italian={italian} />
              <Button
                type="button"
                disabled={!dirty || busy}
                onClick={() => {
                  setReset(reset + 1);
                  setDirty(false);
                  onEdit?.();
                }}
              >
                {t("Cancel", "Annulla")}
              </Button>
              <Button
                type="submit"
                appearance="primary"
                icon={<Check size={16} />}
                disabled={busy}
              >
                {t("Save settings", "Salva impostazioni")}
              </Button>
            </div>
          }
        />
      </form>
    );
  }
  return (
    <form onSubmit={onSubmit}>
      <label>
        {t("Assistant name","Nome assistente")}
        <Input
          name="name"
          defaultValue={initial?.name ?? ""}
          placeholder={t("e.g. Customer support","Es. Supporto clienti")}
          required
          maxLength={80}
          autoFocus={!initial}
        />
      </label>
      <label>
        {t("Description","Descrizione")}
        <Input
          name="description"
          defaultValue={initial?.description ?? ""}
          placeholder={t("What does this assistant do?","Cosa fa questo assistente?")}
          maxLength={300}
        />
      </label>
      {showModel && (
        <label>
          {t("Model","Modello")}
          <Select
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
              {t("Choose an Ollama model","Scegli un modello Ollama")}
            </option>
            {MODELS.map((m) => (
              <option value={m.id} key={m.id}>
                {m.name} · {m.provider}
              </option>
            ))}
          </Select>
          <span className="field-help">
            {preview
              ? "Local model preference. Models do not run in this online demo."
              : "Change it without reimporting documents. Download the model in Ollama before using it; chat runs on this PC."}
          </span>
        </label>
      )}
      <label>
        {t("Instructions","Istruzioni")}
        <Textarea
          name="instructions"
          defaultValue={initial?.instructions ?? ""}
          rows={4}
          maxLength={6000}
          placeholder={t("Answer concisely and explain technical terms.","Rispondi brevemente e spiega i termini tecnici.")}
        />
        <span className="field-help">
          {t("Responses use enabled sources. Instructions are limited to the selected mode’s capacity.","Le risposte usano le fonti abilitate. La lunghezza delle istruzioni dipende dalla modalità selezionata.")}
        </span>
      </label>
      {!showModel && <ResearchSettingsFields initial={initial?.research} />}
      <Button type="submit" appearance="primary" className="button primary" disabled={busy}>
        {busy ? (
          <LoaderCircle className="spin" size={17} />
        ) : (
          <Check size={17} />
        )}{" "}
        {initial ? t("Save settings","Salva impostazioni") : t("Create assistant","Crea assistente")}
      </Button>
    </form>
  );
}
