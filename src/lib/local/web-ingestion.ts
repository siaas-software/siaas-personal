import { LEXICAL_PROFILE } from "../catalog";
import type { LocalDatabase } from "./database";
import { saveWebKnowledge } from "./web-knowledge";
import { requireOllama, embedLocal } from "../ollama";
import { readPublicPage } from "./public-web";
import { chunkText } from "../chunk";

type Dependencies = {
  read?: typeof readPublicPage;
  runtime?: () => Promise<{ embeddingProfile: string }>;
  embed?: typeof embedLocal;
};
const running = new Map<string, Promise<{ status: string; error?: string }>>();

// Shared by automatic template ingestion and explicit retry/refresh. Repeated
// requests for the same source join the current task instead of duplicating it.
export function processWebSource(
  db: LocalDatabase,
  id: string,
  refresh = false,
  dependencies: Dependencies = {},
) {
  const key = `${db.directory}:${id}:${db.documentSnapshot(id).revision}`;
  const active = running.get(key);
  if (active) return active;
  const job = processSource(db, id, refresh, dependencies).finally(() =>
    running.delete(key),
  );
  running.set(key, job);
  return job;
}

async function processSource(
  db: LocalDatabase,
  id: string,
  refresh: boolean,
  dependencies: Dependencies,
) {
  let { doc, revision } = db.documentSnapshot(id);
  if (!doc?.source_url) return { status: "removed" };
  if (doc.enabled === false) return { status: doc.status };
  try {
    if (refresh || !doc.fetched_at) {
      const saved = await saveWebKnowledge(
        db,
        doc.assistant_id,
        { documentId: id },
        dependencies.read,
      );
      ({ doc, revision } = db.documentSnapshot(id));
      if (revision !== saved.revision) return { status: "revoked" };
    }
  } catch {
    const current = db.get("documents", id);
    const error =
      "Page unavailable. Check your connection or the website, then retry. Only readable public HTML and text pages are supported.";
    const written = db.transaction(() => {
      const latest = db.documentSnapshot(id);
      if (!latest.doc || latest.revision !== revision || latest.doc.lease_token)
        return false;
      db.put("documents", { ...latest.doc, error }, true);
      return true;
    });
    if (written && current) db.syncKnowledgeFiles(current.assistant_id);
    else return { status: "revoked" };
    return { status: current?.status ?? "removed", error };
  }
  if (!doc || doc.enabled === false)
    return { status: doc?.status ?? "removed" };
  let embeddingProfile: string | null = null;
  try {
    embeddingProfile = (await (dependencies.runtime ?? requireOllama)())
      .embeddingProfile;
  } catch {
    // The acquired page can still be chunked and searched locally.
  }
  if (db.documentSnapshot(id).revision !== revision)
    return { status: "revoked" };
  const profile = embeddingProfile || LEXICAL_PROFILE;
  if (
    doc.status === "ready" &&
    (!embeddingProfile || doc.embedding_model === profile)
  )
    return { status: "ready" };
  const claim = await db.rpc("claim_document_local", {
    expected_revision: revision,
    target_profile: profile,
    target_document: id,
  });
  if (claim.error) throw claim.error;
  if (!claim.data)
    return { status: db.get("documents", id)?.status ?? "removed" };
  try {
    const chunks = chunkText(doc.raw_text ?? "");
    const vectors = embeddingProfile
      ? await (dependencies.embed ?? embedLocal)(
          chunks,
          "document",
          embeddingProfile,
          fetch,
          { assistantId: doc.assistant_id },
        )
      : [];
    const result = await db.rpc("complete_document_local", {
      target_profile: profile,
      target_document: id,
      token: claim.data,
      chunks: chunks.map((content, i) => ({
        content,
        embedding: vectors[i] ?? null,
      })),
    });
    if (result.error) throw result.error;
    return { status: "ready" };
  } catch {
    const current = db.get("documents", id);
    const error = "Indexing failed. Check the local document model and retry.";
    const failed = await db.rpc("fail_document_local", {
      target_document: id,
      target_profile: profile,
      token: claim.data,
      error,
    });
    if (failed.error) return { status: "revoked" };
    return { status: current ? "error" : "removed", error };
  }
}

export async function processTemplateSources(db: LocalDatabase, ids: string[]) {
  // Bound parallel downloads and embedding work, including templates with many sources.
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(2, ids.length) }, async () => {
      while (cursor < ids.length) {
        const id = ids[cursor++];
        try {
          await processWebSource(db, id);
        } catch {
          console.warn(
            "A template source could not be indexed; retry from Knowledge.",
          );
        }
      }
    }),
  );
}
