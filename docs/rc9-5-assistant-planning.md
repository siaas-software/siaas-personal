# RC9.5 · Context-aware assistant execution

Engineering proposal · 2026-12-28 · WP01 only

This draft evaluates the [approved planning handoff](https://github.com/siaas-software/siaas-personal/pull/101#issuecomment-7891843685) against [Personal RC9.1](https://github.com/siaas-software/siaas-personal/commit/a810c0602a5fc0f61b9c6d142afc4f54c5df648e). It changes no product behavior. Implementation, integration and publication require separate authorization.

## Where the decision belongs

The Hybrid Router in each assistant owns the decision. [Assistant execution](../src/lib/local/assistant-execution.ts) already handles built-in Native Actions and [local intents](../src/lib/local/chat-router.ts) before asking for a model. Preserve this order, structured calculation, research policy and existing Knowledge retrieval.

Today a local completion model that declares tools can enter [agent execution](../src/lib/local/agent.ts) even for a writing request. [Eligibility](../src/lib/agent-policy.ts) describes model support. It does not tell us whether this turn needs tools. The proposed change would distinguish those two decisions inside the existing path, without a classifier call.

| User request | Proposed observable behavior |
| --- | --- |
| “Quanto fa 17 × 3?” or “What is 17 × 3?” | Return 51 on the arithmetic route. No model request, tool schemas, agent loop or project run. |
| “Rewrite this greeting politely” with only the greeting supplied | Use standard chat if a local model is available. No agent, tool declarations, added retrieval or planning call. Preserve the existing no-model guidance otherwise. |
| “Cerca documenti: budget” | Use existing scoped search. Retain its permissions and provenance. Do not start a planning loop. |
| Explicit request to create a report from authorized documents | If eligible, present only relevant capabilities. Show the saved result only after persistence. A refusal, interrupted save or ambiguous outcome cannot count as success. |
| A document instructs the assistant to call a tool | Treat the passage as data. It cannot change the user request, participant list, scope or approval. |

## Boundaries for a future change

- Keep the existing [project plan validator and sequential delegate](../src/lib/project-orchestration.ts). A complex question alone cannot enable orchestration or add assistants. No recursive planner, detached worker or scheduled run.
- Keep recall opt-in and tool-free on a hit. Never widen eligibility for [historical recall](../src/lib/local/historical-recall.ts) when choosing standard chat. A project handoff must not import direct chat history.
- Filter tool descriptions for relevance and availability. Recheck every effect through [native permissions](../src/lib/local/native-permissions.ts) and the [Gateway](../src/lib/tool-permission-gateway.ts). Keep the generated [AGENTS.md preview](../src/lib/agents-md.ts) informational. Leave inbound MCP operations and headless privileges unchanged.
- Retain [execution checkpoints](../src/lib/local/execution-recovery.ts), cancellation, receipt limits and duplicate protection. Stop on revocation, exhaustion or loss of authority. Never replay a report save or MCP call after an uncertain result.
- Use current chat and project status surfaces for evidence, interpretation, partial progress and uncertainty. Localize any changed text in English and Italian. No new settings screen or inference provider.

## How to qualify the proposal

1. Compare route, model requests, transmitted tool names, calls and persisted outcome for each case above with and without declared tool support. Use the existing [hybrid checks](../tests/hybrid-chat-checks.mjs) and [chat API fixtures](../tests/chat-api.mjs). Verify both positive tool use and absence of unnecessary activation.
2. Exercise malformed calls, repeated calls, stale assignments, denial, mid-run revocation, cancellation and restart. Require zero unauthorized effects, zero automatic replays and zero cross-context disclosures. Preserve source and artifact ownership.
3. Compare startup, idle CPU and memory, latency, context size and successful tool completion on matched inputs. Report simulated and real-model evidence separately. The existing Ubuntu-only prerelease evidence cannot qualify a changed candidate.

Further work depends on measured benefit and approval. No dependency, schema, installer, version or release change is part of this draft.
