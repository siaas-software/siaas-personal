# Assistant sources

Every assistant can use **both local indexed documents and explicitly configured websites**, including standard chat models. There is no exclusive research-mode selector. Standard source retrieval and website consultation need no additional service.

## Standard source workflow

1. Retrieve matching local indexed documents. If embeddings are unavailable or return no match, use a deterministic, assistant-scoped lexical passage lookup.
2. Remove common English/Italian stop words from the current question and measure meaningful-term coverage in the retrieved passages. If at least 80% of those terms occur and no current/website information is requested, skip website requests. This is a routing heuristic, **not** a correctness or semantic completeness check.
3. Otherwise read only configured websites that the user has approved, respecting Page/Section scope, page budget, response size, redirects, timeout and private-network protections. Greetings and explicit local-only requests never consult websites or generic search. No question or document body is sent to a configured website: consultation is a bounded GET of the configured URL and allowed direct links.
4. Answer using available numbered sources and disclose warnings or missing information. Failures preserve already collected citations and conversations.

Local matching is conservative and can miss relevant passages. Broad questions may trigger configured-site consultation even when local material contains an answer. No arbitrary Internet search occurs in the standard workflow.

## Assistant research panel

Website URL, Page/Section scope, maximum pages and timeout are always available. **Page** reads the configured page. **Section** additionally follows direct links under the same origin and configured path, bounded to one hop.

**Knowledge Sources** are persistent imports saved and indexed for the assistant. **Configured websites** are consulted on demand for a question and are not automatically imported into Knowledge Sources. Conversation citations can retain the evidence used; imported website snapshots remain separately available offline after indexing.
