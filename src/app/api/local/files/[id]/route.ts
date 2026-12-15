import { isDesktop } from "@/lib/runtime";
import { localWorkspace, fail, HttpError, uuid } from "@/lib/http";
import { MAX_FILE_BYTES } from "@/lib/catalog";
import { readFileSync } from "node:fs";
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
    const { discardEmptyUpload, saveImportedFile, KnowledgeError } =
      await import("@/lib/local/knowledge");
    if (new URL(req.url).searchParams.get("discardEmptyDraft") === "true")
      discardEmptyDraft = () => discardEmptyUpload(db, doc.id, revision!);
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
    // Only transport failures may discard a draft. Never attempt cleanup
    // after a save conflict or a partially committed filesystem write.
    discardEmptyDraft = undefined;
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
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    if (!isDesktop()) throw new HttpError(404, "Solo desktop.");
    const { db, tenantId } = await localWorkspace(req);
    const id = uuid.parse((await params).id);
    const owner = new URL(req.url).searchParams.get("attachmentOwner");
    if (owner !== null) {
      // Read old chat attachments in place. Never provision storage or process bytes.
      const file = db.transaction(() => {
        if (!db.sql.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='media_files'").get())
          return;
        return db.sql.prepare(`
          SELECT f.mime, f.bytes FROM media_files f
          JOIN assistants a ON a.id=f.assistant_id AND a.project_id=f.project_id
          JOIN projects p ON p.id=f.project_id
          WHERE f.id=? AND f.assistant_id=? AND a.tenant_id=? AND p.tenant_id=?
        `).get(id, uuid.parse(owner), tenantId, tenantId);
      });
      if (!file || (file.mime !== "image/png" && file.mime !== "video/mp4"))
        throw new HttpError(404, "File non trovato.");
      return new Response(new Uint8Array(file.bytes as Uint8Array), {
        headers: {
          "Content-Type": file.mime,
          "Content-Disposition": `attachment; filename="${id}.${file.mime === "image/png" ? "png" : "mp4"}"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }
    const { doc, revision } = db.documentSnapshot(id);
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
