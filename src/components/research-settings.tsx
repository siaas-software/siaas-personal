"use client";
import {
  AdvancedDisclosure,
  CapabilitySwitch,
  SettingsSection,
} from "./settings-controls";
import { Button, Dropdown, Field, Option } from "@fluentui/react-components";
import { useState } from "react";
import { useInterfaceLanguage } from "./interface-language";
import { researchSettingsSchema, type ResearchSettings } from "@/lib/research";
export function ResearchSettingsFields({
  initial,
  onEdit,
}: {
  initial?: ResearchSettings;
  onEdit?: () => void;
}) {
  const italian = useInterfaceLanguage();
  const t = (en: string, it: string) => (italian ? it : en);
  const [value, updateValue] = useState<ResearchSettings>(() =>
    researchSettingsSchema.parse(initial ?? {}),
  );
  function setValue(next: React.SetStateAction<ResearchSettings>) {
    onEdit?.();
    updateValue(next);
  }
  return (
    <SettingsSection title={t("Assistant research", "Ricerca dell’assistente")}>
      <input type="hidden" name="research" value={JSON.stringify(value)} />
      <CapabilitySwitch
        label={t("Consult configured websites", "Consulta i siti configurati")}
        hint={
          value.websites.length
            ? t(
                "Save to apply. Local sources take priority. Websites are read on demand and stay separate from imported sources.",
                "Salva per applicare. Le fonti locali hanno priorità. I siti vengono consultati su richiesta, separatamente dalle fonti importate.",
              )
            : t(
                "Add a website to configure on-demand access.",
                "Aggiungi un sito per configurare la consultazione su richiesta.",
              )
        }
        disabled={!value.websites.length}
        checked={value.websites.length > 0 && value.websitesConfirmed}
        onChange={(checked) =>
          setValue({
            ...value,
            websitesConfirmed: checked,
            migrationNotice:
              checked && value.migrationNotice === "legacy_documents"
                ? undefined
                : value.migrationNotice,
          })
        }
      />
      {!value.websitesConfirmed && value.websites.length > 0 && (
        <p className="field-help">
          {t(
            "Website consultation is off. Saved addresses are retained.",
            "Consultazione disattivata. Gli indirizzi salvati vengono conservati.",
          )}
        </p>
      )}
      {value.websites.map((site, index) => (
        <div className="research-website" key={index}>
          <label>
            {t("Website URL", "URL del sito")} {index + 1}
            <input
              type="url"
              required
              value={site.url}
              maxLength={1500}
              placeholder="https://example.org/"
              onChange={(e) =>
                setValue({
                  ...value,
                  websites: value.websites.map((s, i) =>
                    i === index ? { ...s, url: e.target.value } : s,
                  ),
                })
              }
            />
          </label>
          <Field label={t("Scope", "Ambito")}>
            <Dropdown
              inlinePopup
              selectedOptions={[site.scope]}
              value={
                site.scope === "page"
                  ? t("Page", "Pagina")
                  : t(
                      "Section and direct links",
                      "Sezione e collegamenti diretti",
                    )
              }
              onOptionSelect={(_, { optionValue }) => {
                if (optionValue !== "page" && optionValue !== "section") return;
                setValue((current) => ({
                  ...current,
                  websites: current.websites.map((entry, i) =>
                    i === index ? { ...entry, scope: optionValue } : entry,
                  ),
                }));
              }}
            >
              <Option value="page">{t("Page", "Pagina")}</Option>
              <Option value="section">
                {t(
                  "Section and direct links",
                  "Sezione e collegamenti diretti",
                )}
              </Option>
            </Dropdown>
          </Field>
          <button
            type="button"
            className="button"
            aria-label={`${t("Remove website", "Rimuovi sito")} ${index + 1}`}
            onClick={() =>
              setValue({
                ...value,
                websites: value.websites.filter((_, i) => i !== index),
              })
            }
          >
            {t("Remove", "Rimuovi")}
          </button>
        </div>
      ))}
      <Button
        type="button"
        disabled={value.websites.length >= 10}
        onClick={() =>
          setValue({
            ...value,
            websites: [...value.websites, { url: "", scope: "page" }],
          })
        }
      >
        {t("Add website", "Aggiungi sito")}
      </Button>
      <AdvancedDisclosure
        title={t(
          "Research limits and source selection",
          "Limiti e selezione delle fonti",
        )}
      >
        <p className="field-help">
          {t(
            "Page reads one address. Section also follows direct links under the same path. Websites can be consulted for current information or when local sources cover less than 80% of relevant terms. Local-only requests stay local.",
            "Pagina legge un solo indirizzo. Sezione segue anche i link diretti nello stesso percorso. I siti possono essere consultati per informazioni attuali o quando le fonti locali coprono meno dell’80% dei termini rilevanti. Le richieste solo locali restano locali.",
          )}
        </p>
        <div className="research-limits">
          <label>
            {t("Maximum pages", "Numero massimo di pagine")}
            <input
              type="number"
              min={1}
              max={12}
              required
              value={value.maxPages}
              onChange={(e) =>
                setValue({ ...value, maxPages: Number(e.target.value) })
              }
            />
          </label>
          <label>
            {t(
              "Research timeout (seconds)",
              "Tempo massimo di ricerca (secondi)",
            )}
            <input
              type="number"
              min={20}
              max={120}
              required
              value={value.timeoutSeconds}
              onChange={(e) =>
                setValue({ ...value, timeoutSeconds: Number(e.target.value) })
              }
            />
          </label>
        </div>
      </AdvancedDisclosure>
    </SettingsSection>
  );
}
