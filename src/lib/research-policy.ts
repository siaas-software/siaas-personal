import type { Source } from "./catalog";
// This policy is deterministic; lexical coverage is routing evidence, not verification.
const stop = new Set(
  "what which when where who why how does do is are was were the a an and or of in on at to for with from about can could would should tell explain please mi il lo la le gli i un una uno di del della dei delle in su per con da che cosa come quale quali quanto quando dove sono è e o si me my our mio mia miei nostro nostra spiega dimmi favore".split(
    " ",
  ),
);
export function researchTerms(text: string) {
  return [
    ...new Set(
      (
        text.toLocaleLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}_-]{2,}/gu) || []
      ).filter((w) => !stop.has(w)),
    ),
  ];
}
export function sourceWorkflowDecision(question: string, sources: Source[]) {
  if (
    /^\s*(hi|hello|hey|thanks|thank you|ciao|grazie|buongiorno|buonasera)[!.\s]*$/i.test(
      question,
    )
  )
    return {
      consultWebsites: false,
      reason: "conversation" as const,
      coverage: 1,
    };
  if (
    /(?:only|just|solo|soltanto)\s+(?:the\s+|i\s+)?(?:local\s+)?(?:documents?|files?|documenti|file)|(?:do not|don't|non)\s+(?:use|access|consult|usare|accedere|consultare)\s+(?:the\s+|a\s+)?(?:web|internet|siti)/i.test(
      question,
    )
  )
    return {
      consultWebsites: false,
      reason: "local_only" as const,
      coverage: 0,
    };
  const fresh =
    /\b(latest|current|today|now|recent|online|website|internet|web|aggiornat\w*|attual\w*|oggi|adesso|recent\w*|sito|siti)\b/i.test(
      question,
    );
  const terms = researchTerms(question).filter(
    (w) =>
      !/^(latest|current|today|now|recent|online|website|internet|web|oggi|adesso|sito|siti)$/.test(
        w,
      ) && !/^(aggiornat|attual|recent)/.test(w),
  );
  const text = researchTerms(sources.map((s) => s.content).join(" "));
  const coverage = terms.length
    ? terms.filter((w) => text.includes(w)).length / terms.length
    : 0;
  const sufficient = sources.length > 0 && terms.length > 0 && coverage >= 0.8;
  return {
    consultWebsites: fresh || !sufficient,
    reason: fresh
      ? ("freshness" as const)
      : sufficient
        ? ("local_coverage" as const)
        : ("coverage_gap" as const),
    coverage,
  };
}
