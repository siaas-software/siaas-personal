import { desktopApplication } from "@/lib/local/application";
import {
  abandonExecution,
  assertExecution,
} from "@/lib/local/execution-recovery";
import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { z } from "zod";
import { localWorkspace, fail, HttpError, jsonBody, uuid } from "@/lib/http";
import { rejectRetiredCommand, localIntent } from "@/lib/local/chat-router";
import { getAction } from "@/lib/local/actions";
import type { AssistantExecutionEvent } from "@/lib/local/assistant-execution";
import { OllamaError } from "@/lib/ollama";
import type { Assistant, Source } from "@/lib/catalog";

export const runtime = "nodejs";
export const maxDuration = 300;

export async function POST(req: Request) {
  try {
    const { db, tenantId } = await localWorkspace(req);
    const {
      conversation_id,
      question,
      language,
      action_id,
      recall: requestedRecall,
      request_id,
    } = z
      .object({
        language: z.enum(["en", "it"]).default("en"),
        conversation_id: uuid,
        request_id: uuid.optional(),
        recall: z.boolean().default(false),
        action_id: z.string().min(1).max(100).optional(),
        question: z.string().trim().min(1).max(1800),
      })
      .parse(await jsonBody(req, 30_000));
    rejectRetiredCommand(question);
    const { data: conversation, error: cError } = await db
      .from("conversations")
      .select("*")
      .eq("id", conversation_id)
      .eq("tenant_id", tenantId)
      .maybeSingle();
    if (cError) throw cError;
    if (!conversation) throw new HttpError(404, "Conversazione non trovata.");
    const { data: assistant, error: aError } = await db
      .from("assistants")
      .select("*")
      .eq("id", conversation.assistant_id)
      .eq("tenant_id", tenantId)
      .maybeSingle();
    if (aError) throw aError;
    if (!assistant) throw new HttpError(404, "Assistente non trovato.");
    const recall = requestedRecall && assistant.recall_enabled !== false && !action_id && !localIntent(question);
    const action = action_id ? getAction(db, action_id) : undefined;
    if (
      !assistant.model_id &&
      !(action?.kind === "builtin" && action.execution === "native") &&
      !(action === undefined && localIntent(question))
    )
      throw new OllamaError(
        409,
        language === "it"
          ? "Questa richiesta richiede un modello locale oppure una domanda più specifica. Scrivi /aiuto."
          : "This request needs a local model or a more specific question. Type /help.",
      );
    const responseId = randomUUID();
    const turn = db.startChatTurn(
      conversation_id,
      {
        tenant_id: tenantId,
        assistant_id: assistant.id,
        conversation_id,
        role: "user",
        content: question,
        // Do not feed a recall-assisted answer back into subsequent history,
        // especially after a revocation or a switch to a tool-capable model.
        ...(recall ? { recall_requested: true } : {}),
        ...(action ? { action_id: action.id, action_name: action.name } : {}),
      },
      {
        id: responseId,
        tenant_id: tenantId,
        assistant_id: assistant.id,
        conversation_id,
        role: "assistant",
        status: "pending",
        model_id: assistant.model_id,
      },
      request_id,
    );
    if (turn.status === "duplicate")
      throw new HttpError(409, "Duplicate execution.");
    if (turn.status === "limited") {
      const seconds = turn.retryAfter;
      const error =
        language === "it"
          ? `Limite di 12 messaggi al minuto raggiunto. Riprova tra ${seconds} secondi.`
          : `The 12-message-per-minute limit was reached. Try again in ${seconds} seconds.`;
      return Response.json(
        { error },
        {
          status: 429,
          headers: {
            "Retry-After": String(seconds),
            "Cache-Control": "no-store",
          },
        },
      );
    }
    if (turn.status === "busy")
      throw new HttpError(
        409,
        "Una risposta è già in corso in questa conversazione.",
      );
    const { lease, traceId } = turn;
    const scope = {
      projectId: assistant.project_id,
      sessionId: conversation_id,
      traceId,
      lease,
    };
    const scopeOwner = assistant.id;
    function pending() {
      assertExecution(db, scope, scopeOwner, true);
      const current = db.get("messages", responseId);
      if (
        !current ||
        current.status !== "pending" ||
        current.chat_trace_id !== traceId ||
        current.assistant_id !== scopeOwner ||
        current.conversation_id !== conversation_id
      )
        throw new Error("Chat turn changed.");
      return current;
    }
    try {
      let disconnected = false;
      const agentAbort = new AbortController();
      let task: Promise<void>;
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          const send = (event: object) => {
            if (!disconnected)
              try {
                controller.enqueue(
                  new TextEncoder().encode(JSON.stringify(event) + "\n"),
                );
              } catch {
                disconnected = true;
              }
          };
          task = (async () => {
            let text = "";
            let sources: Source[] = [];
            let savedAt = Date.now();
            try {
              const result = await desktopApplication(db, req).execute({
                assistant: assistant as Assistant,
                question,
                action,
                language,
                chatTurn: { traceId, lease },
                recall,
                commitResult(result) {
                  db.put(
                    "messages",
                    {
                      ...pending(),
                      content: result.text || result.error || "",
                      status: result.status,
                      memory_usage: result.memoryUsage,
                      error: result.error,
                      sources: result.sources,
                      ...(result.artifacts.length
                        ? { artifacts: result.artifacts }
                        : {}),
                      ...(result.structuredAnalysis
                        ? { structured_analysis: result.structuredAnalysis }
                        : {}),
                      agent_mode: result.agentMode,
                      // Preserve RC8 proof and excerpt rules after a model switch.
                      ...(result.agentHistory ? { agent_history: true } : {}),
                      execution_path: result.executionPath,
                      model_id: [
                        "native-action",
                        "arithmetic",
                        "structured",
                        "document",
                        "website",
                        "help",
                        "clarify",
                      ].includes(result.executionPath)
                        ? null
                        : assistant.model_id,
                      input_tokens: result.inputTokens,
                      output_tokens: result.outputTokens,
                    },
                    true,
                  );
                },
                conversationId: conversation_id,
                signal: AbortSignal.any([agentAbort.signal, req.signal]),
                emit(event: AssistantExecutionEvent) {
                  if (event.type === "delta" && typeof event.text === "string")
                    text += event.text;
                  if (event.type === "sources" && Array.isArray(event.sources))
                    sources = event.sources as Source[];
                  // Only the persisted, receipted projection can supply download links.
                  if (event.type !== "artifacts") send(
                    event.type === "start"
                      ? { ...event, id: responseId }
                      : event,
                  );
                  if (
                    event.type === "steps" ||
                    event.type === "research" ||
                    event.type === "artifacts" ||
                    Date.now() - savedAt > 1500
                  ) {
                    db.transaction(() => {
                      const current = pending();
                      db.put(
                        "messages",
                        {
                          ...current,
                          content: text,
                          sources,
                          ...(event.type === "steps"
                            ? { agent_steps: event.steps }
                            : {}),
                          ...(event.type === "research"
                            ? {
                                research_warnings: event.warnings,
                                research_missing: event.missing,
                              }
                            : {}),
                          ...(event.type === "artifacts"
                            ? { artifacts: event.artifacts }
                            : {}),
                        },
                        true,
                      );
                    });
                    savedAt = Date.now();
                  }
                },
                async saveArtifacts(artifacts) {
                  db.transaction(() => {
                    db.put("messages", { ...pending(), artifacts }, true);
                  });
                },
              });
              if (result.status === "error")
                send({ type: "error", error: result.error, id: responseId });
              else send({ type: "done", id: responseId });
            } catch (error) {
              const message =
                error instanceof OllamaError
                  ? error.message
                  : "Execution interrupted. Inspect the conversation before repeating / Esecuzione interrotta. Controlla la conversazione prima di ripetere.";
              abandonExecution(
                db,
                traceId,
                lease,
                agentAbort.signal.aborted || req.signal.aborted,
              );
              send({ type: "error", error: message, id: responseId });
            } finally {
              if (!disconnected) controller.close();
            }
          })();
        },
        cancel() {
          disconnected = true;
          agentAbort.abort();
        },
      });
      after(async () => {
        await task;
      });
      return new Response(stream, {
        headers: {
          "X-Siaas-Response-Id": responseId,
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    } catch (error) {
      abandonExecution(db, traceId, lease, req.signal.aborted);
      throw error;
    }
  } catch (error) {
    return fail(error);
  }
}
