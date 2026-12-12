import { LEXICAL_PROFILE } from "@/lib/catalog";
import { isDesktop } from "@/lib/runtime";
import { localWorkspace, fail, HttpError, uuid } from "@/lib/http";
import { requireOllama, embedLocal, OllamaError } from "@/lib/ollama";
import { chunkText } from "@/lib/chunk";
import { extractDocument } from "@/lib/ingestion";
export const runtime = "nodejs";
export const maxDuration = 300;
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { db } = await localWorkspace(req);
    const id = uuid.parse((await params).id);
    const { doc, revision } = db.documentSnapshot(id);
    if (!doc) throw new HttpError(404, "Documento non trovato.");
    if (doc.enabled === false) throw new HttpError(409, "Document disabled.");
    const check = () => {
      req.signal.throwIfAborted();
      if (db.documentSnapshot(id).revision !== revision)
        throw new HttpError(409, "Document changed.");
    };
    if (isDesktop() && doc.source_url) {
      const { localDatabase } = await import("@/lib/local/database");
      const { processWebSource } = await import("@/lib/local/web-ingestion");
      check();
      const result = await processWebSource(localDatabase(), id);
      return Response.json(result, {
        status: result.status === "ready" ? 200 : 202,
      });
    }
    if (["xlsx", "csv"].includes(doc.kind)) {
      const { importStructured } = await import("@/lib/structured/store");
      check();
      return Response.json(
        await importStructured(db, id, req.signal, revision!),
      );
    }
    const embeddingProfile = await requireOllama()
      .then((r) => r.embeddingProfile)
      .catch((error) => {
        if (error instanceof OllamaError && error.status === 503) return null;
        throw error;
      });
    check();
    const profile = embeddingProfile ?? LEXICAL_PROFILE;
    if (
      doc.status === "ready" &&
      (doc.embedding_model === profile || !embeddingProfile)
    )
      return Response.json({ ok: true });
    const { data: token, error: claimError } = await db.rpc(
      "claim_document_local",
      {
        expected_revision: revision,
        target_profile: profile,
        target_document: id,
      },
    );
    if (claimError) throw claimError;
    if (!token)
      throw new HttpError(
        409,
        "Elaborazione già in corso. Riprova tra qualche minuto.",
      );
    try {
      let text = doc.raw_text ?? "";
      if (isDesktop() && doc.source_id) {
        const { localDatabase } = await import("@/lib/local/database");
        const { readLinkedDocument } = await import("@/lib/local/knowledge");
        text = await extractDocument(
          new Blob([readLinkedDocument(localDatabase(), doc)]),
          doc.kind,
        );
      } else if (doc.storage_path) {
        const { data: file, error: e } = await db.storage
          .from("documents")
          .download(doc.storage_path);
        if (e || !file)
          throw new Error(
            "Importazione del file incompleta. Rimuovi il documento e importalo nuovamente.",
          );
        text = await extractDocument(file, doc.kind);
      }
      check();
      const chunks = chunkText(text);
      const embeddings = embeddingProfile
        ? await embedLocal(chunks, "document", profile, fetch, {
            assistantId: doc.assistant_id,
          })
        : [];
      check();
      const { error: e } = await db.rpc("complete_document_local", {
        target_profile: profile,
        target_document: id,
        token,
        chunks: chunks.map((content, i) => ({
          content,
          embedding: embeddings[i] ?? null,
        })),
      });
      if (e) throw e;
      return Response.json({ ok: true, chunks: chunks.length });
    } catch (error) {
      const safe =
        error instanceof OllamaError ||
        (error instanceof Error &&
          /documento|file|OCR|caratteri|PDF|DOCX/i.test(error.message))
          ? error.message
          : "Elaborazione non riuscita. Verifica il servizio AI e riprova.";
      await db.rpc("fail_document_local", {
        target_document: id,
        target_profile: profile,
        token,
        error: safe,
      });
      throw new HttpError(422, safe);
    }
  } catch (error) {
    return fail(error);
  }
}
