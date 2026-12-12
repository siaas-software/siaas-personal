import { sourceWorkflowDecision } from "../research-policy";
import { createHash } from "node:crypto";
import type { AgentStep, Source } from "../catalog";
import {
  researchSettingsSchema,
  withinWebsite,
  type ResearchSettings,
} from "../research";
import {
  readPublicPage,
  excerptForQuery,
} from "./public-web";

export type ResearchResult = {
  sources: Source[];
  steps: AgentStep[];
  warnings: string[];
  missing: string[];
};
type Dependencies = { read: typeof readPublicPage };
const defaultDependencies: Dependencies = { read: readPublicPage };
export function webSource(
  page: { url: string; title: string; content: string; fetchedAt: string },
  kind: "website" | "web",
  question: string,
): Source {
  const id =
    "web_" + createHash("sha256").update(page.url).digest("hex").slice(0, 24);
  return {
    id,
    document_id: id,
    title: page.title,
    content: excerptForQuery(page.content, question, 3000),
    similarity: 0,
    position: 0,
    kind,
    url: page.url,
    fetched_at: page.fetchedAt,
  };
}
export async function runResearchWorkflow(
  options: {
    settings: ResearchSettings;
    assistantId?: string;
    websiteEnabled?: (url: string) => boolean;
    question: string;
    modelId: string;
    sources: Source[];
    signal: AbortSignal;
    language?: "en" | "it";
    emit: (
      event:
        | { type: "activity"; text: string }
        | { type: "sources"; sources: Source[] }
        | { type: "steps"; steps: AgentStep[] }
        | { type: "research"; warnings: string[]; missing: string[] },
    ) => void;
  },
  dependencies: Dependencies = defaultDependencies,
): Promise<ResearchResult> {
  const settings = researchSettingsSchema.parse(options.settings);
  const t = (en: string, it: string) => (options.language === "it" ? it : en);
  const result: ResearchResult = {
    sources: [...options.sources],
    steps: [],
    warnings: [],
    missing: [],
  };
  const signal = AbortSignal.any([
    options.signal,
    AbortSignal.timeout(settings.timeoutSeconds * 1000),
  ]);
  const step = (
    tool: AgentStep["tool"],
    detail: string,
    status: AgentStep["status"] = "success",
  ) => {
    result.steps.push({ tool, detail, status });
    options.emit({ type: "steps", steps: [...result.steps] });
  };
  const remember = (s: Source) => {
    const index = result.sources.findIndex((x) => x.id === s.id);
    if (index >= 0) result.sources[index] = s;
    else if (result.sources.length < 20) result.sources.push(s);
    options.emit({ type: "sources", sources: [...result.sources] });
  };
  try {
    signal.throwIfAborted();
    const local = sourceWorkflowDecision(options.question, result.sources);
    if (local.reason === "conversation") return result;
    if (!settings.websitesConfirmed && settings.websites.length)
      result.warnings.push(
        t(
          "Saved websites were inactive in the previous configuration. Confirm their use in assistant configuration before on-demand consultation; URLs are preserved.",
          "I siti salvati erano inattivi nella configurazione precedente. Conferma il loro utilizzo nella configurazione dell’assistente prima della consultazione; gli URL sono conservati.",
        ),
      );
    let pages = 0;
    if (
      local.consultWebsites &&
      settings.websites.length &&
      settings.websitesConfirmed
    ) {
      options.emit({
        type: "activity",
        text:
          local.reason === "freshness"
            ? t(
                "Current or website information requested: consulting configured websites…",
                "Richieste informazioni attuali o dai siti: consulto i siti configurati…",
              )
            : t(
                "Local sources do not cover enough question terms: consulting configured websites…",
                "Le fonti locali non coprono abbastanza termini della domanda: consulto i siti configurati…",
              ),
      });
      const queue = settings.websites.map((s) => s.url);
      const visited = new Set<string>();
      while (queue.length && pages < settings.maxPages) {
        signal.throwIfAborted();
        const url = queue.shift()!;
        if (visited.has(url) || options.websiteEnabled?.(new URL(url).href) === false) continue;
        visited.add(url);
        pages++;
        try {
          const page = await dependencies.read(url, signal, settings.websites, options.websiteEnabled);
          if (options.websiteEnabled?.(page.url) === false) continue;
          remember(webSource(page, "website", options.question));
          if (
            settings.websites.some(
              (s) => s.url === url && s.scope === "section",
            )
          )
            queue.push(
              ...page.links
                .filter(
                  (l) =>
                    settings.websites.some((s) => withinWebsite(l, s)) &&
                    !visited.has(l),
                )
                .slice(0, settings.maxPages),
            );
        } catch {
          signal.throwIfAborted();
          result.warnings.push(
            t(
              "A configured page could not be read or was not allowed.",
              "Una pagina configurata non è leggibile o non è consentita.",
            ),
          );
        }
      }
      step(
        "search_websites",
        t(
          `${pages} pages attempted; configured scope and page limits enforced.`,
          `${pages} pagine tentate; ambito configurato e limiti rispettati.`,
        ),
      );
      if (queue.length)
        result.warnings.push(
          t(
            "Configured website consultation reached the page budget.",
            "Consultazione dei siti limitata dal budget di pagine.",
          ),
        );
    } else if (local.reason === "local_coverage") {
      options.emit({
        type: "activity",
        text: t(
          "Local sources cover at least 80% of question terms; skipping website requests. This routing rule is not evidence verification.",
          "Le fonti locali coprono almeno l’80% dei termini della domanda; evito richieste ai siti. Questa regola decide il percorso, non verifica le fonti.",
        ),
      });
    }
    if (local.reason !== "local_only" && !result.sources.length)
      result.warnings.push(t("No relevant sources were found.", "Nessuna fonte pertinente trovata."));
  } catch {
    if (options.signal.aborted) throw options.signal.reason;
    const reason = signal.aborted
      ? t(
          "Research time limit reached.",
          "Tempo massimo della ricerca raggiunto.",
        )
      : t(
          "Configured website consultation could not complete. Available sources and citations are preserved.",
          "Consultazione dei siti configurati non completata. Fonti e citazioni disponibili sono conservate.",
        );
    result.warnings.push(reason);
    step("search_websites", reason, "error");
  } finally {
    result.warnings = [...new Set(result.warnings)];
    options.emit({
      type: "research",
      warnings: result.warnings,
      missing: result.missing,
    });
  }
  return result;
}
