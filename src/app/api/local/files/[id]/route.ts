import { isDesktop } from "@/lib/runtime";
import { localWorkspace, fail, HttpError, uuid } from "@/lib/http";
import { MAX_FILE_BYTES } from "@/lib/catalog";
import { existsSync, readFileSync } from "node:fs";
export async function PUT(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let discardEmptyDraft: (() => void) | undefined;
  try {
    if (!isDesktop()) throw new HttpError(404, "Solo desktop.");
    await localWorkspace(req);
    const { localDatabase } = await import("@/lib/local/database");
    const db = localDatabase(),
      { doc, revision } = db.documentSnapshot(uuid.parse((await params).id));
    if (!doc?.storage_path) throw new HttpError(404, "File non trovato.");
    if (new URL(req.url).searchParams.get("discardEmptyDraft") === "true") {
      // The previous client issued an unconditional DELETE after a failed PUT.
      // Only remove this exact unfilled draft. Never unlink a managed file.
      discardEmptyDraft = () => {
        const removed = db.transaction(() => {
          const latest = db.documentSnapshot(doc.id);
          const row = latest.doc;
          if (
            !row ||
            latest.revision !== revision ||
            row.status !== "queued" ||
            row.enabled === false ||
            row.source_id ||
            row.content_hash ||
            row.lease_token ||
            row.attempts ||
            !row.storage_path ||
            existsSync(db.filePath(row.storage_path))
          )
            return false;
          db.sql.prepare("DELETE FROM documents WHERE id=?").run(doc.id);
          return true;
        });
        if (removed) db.syncKnowledgeFiles(doc.assistant_id);
      };
    }
    const reader = req.body?.getReader();
    if (!reader) throw new HttpError(400, "File vuoto.");
    let size = 0;
    const parts: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_FILE_BYTES || size > doc.byte_size) {
        await reader.cancel();
        throw new HttpError(413, "File troppo grande.");
      }
      parts.push(value);
    }
    if (size !== doc.byte_size || !size)
      throw new HttpError(400, "File incompleto.");
    const { saveImportedFile, KnowledgeError } =
      await import("@/lib/local/knowledge");
    try {
      return Response.json(
        saveImportedFile(db, doc.id, Buffer.concat(parts), revision!),
      );
    } catch (error) {
      if (error instanceof KnowledgeError)
        throw new HttpError(409, error.message);
      throw error;
    }
  } catch (error) {
    try {
      discardEmptyDraft?.();
    } catch (cleanupError) {
      return fail(cleanupError);
    }
    return fail(error);
  }
}
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    if (!isDesktop()) throw new HttpError(404, "Solo desktop.");
    const { localDatabase } = await import("@/lib/local/database");
    const db = localDatabase(),
      { doc, revision } = db.documentSnapshot(uuid.parse((await params).id));
    if (!doc || (!doc.storage_path && !doc.source_id))
      throw new HttpError(404, "File non trovato.");
    const { readLinkedDocument } = await import("@/lib/local/knowledge");
    const bytes = db.transaction(() => {
      if (db.documentSnapshot(doc.id).revision !== revision)
        throw new HttpError(409, "Document changed during read.");
      return doc.source_id
        ? readLinkedDocument(db, doc)
        : readFileSync(db.filePath(doc.storage_path));
    });
    return new Response(bytes, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(doc.title)}`,
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return fail(error);
  }
}
