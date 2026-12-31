import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  closeSync, constants, fstatSync, openSync, readSync,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
} from "node:fs";
import {
  basename,
  extname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { FILE_EXTENSIONS, MAX_FILE_BYTES } from "../catalog";
import { LOCAL_USER_ID } from "../runtime";
import type { LocalDatabase } from "./database";

type Row = Record<string, any>;
export class KnowledgeError extends Error {}
export const fingerprint = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const inside = (root: string, path: string) => {
  const rel = relative(root, path);
  return (
    rel === "" ||
    (!rel.startsWith(".." + sep) && rel !== ".." && !isAbsolute(rel))
  );
};

// Automated association must not follow a swapped link or allocate an
// unbounded file after the initial directory scan.
function checkedHash(path:string, expected: ReturnType<typeof lstatSync>){
  const fd=openSync(path,constants.O_RDONLY|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0));
  try{
    const stat=fstatSync(fd);
    if(!expected||!stat.isFile()||stat.dev!==expected.dev||stat.ino!==expected.ino||stat.size!==expected.size||stat.nlink!==1||
      (process.platform!=="win32"&&stat.uid!==process.getuid?.()))throw new KnowledgeError("Invalid selection.");
    const bytes=Buffer.alloc(stat.size);
    for(let i=0;i<bytes.length;){
      const n=readSync(fd,bytes,i,bytes.length-i,null);
      if(!n)throw new KnowledgeError("Invalid selection.");
      i+=n;
    }
    if(readSync(fd,Buffer.alloc(1),0,1,null))throw new KnowledgeError("Changed selection.");
    return fingerprint(bytes);
  }finally{closeSync(fd);}
}

// Refuse private WP01 installation trees, including the other slot and
// its backups. Comparing a path must never require opening the sibling.
export function privateInstallation(path: string) {
  return path.split(sep).some(part => /^\.siaas-personal-1\.1\.0-rc\.9\.(?:1|5)(?:-secondary)?$/i.test(part));
}

export function scanFolder(
  db: LocalDatabase,
  path: string,
  recursive: boolean,
  revalidate?: () => void,
) {
  if (!isAbsolute(path))
    throw new KnowledgeError("Inserisci il percorso completo della cartella.");
  let root: string;
  try {
    root = realpathSync(path);
    if (!lstatSync(root).isDirectory()) throw new Error();
  } catch {
    throw new KnowledgeError(
      "Cartella non disponibile. Verifica il percorso o ricollega il disco.",
    );
  }
  const data = realpathSync(db.directory);
  if (inside(data, root) || privateInstallation(root))
    throw new KnowledgeError(
      "Scegli una cartella esterna all’archivio gestito da SIAAS Personal.",
    );
  const files: {
    relative_path: string;
    kind: string;
    byte_size: number;
    hash: string;
  }[] = [];
  let skipped = 0,
    visited = 0;
  const walk = (dir: string, depth: number) => {
    if (depth > 30)
      throw new KnowledgeError(
        "Cartella troppo articolata. Scegli una sottocartella.",
      );
    for (const item of readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      if (++visited > 5000)
        throw new KnowledgeError(
          "Troppi elementi. Scegli una cartella più specifica.",
        );
      const full = join(dir, item.name);
      if (
        item.isSymbolicLink() ||
        item.name.startsWith(".") ||
        inside(data, full)
      ) {
        skipped++;
        continue;
      }
      if (item.isDirectory()) {
        if (recursive) walk(full, depth + 1);
        continue;
      }
      const kind = extname(item.name).slice(1).toLowerCase();
      if (!item.isFile() || !FILE_EXTENSIONS.includes(kind)) {
        skipped++;
        continue;
      }
      const stat = lstatSync(full);
      if (
        !stat.isFile() ||
        stat.isSymbolicLink() ||
        (revalidate && stat.nlink !== 1) ||
        !inside(root, realpathSync(full))
      ) {
        skipped++;
        continue;
      }
      if (!stat.size || stat.size > MAX_FILE_BYTES) {
        skipped++;
        continue;
      }
      if (files.length >= 100)
        throw new KnowledgeError(
          "La cartella supera 100 documenti supportati. Scegli una sottocartella.",
        );
      revalidate?.();
      files.push({
        relative_path: relative(root, full),
        kind,
        byte_size: stat.size,
        hash: revalidate ? checkedHash(full, stat) : fingerprint(readFileSync(full)),
      });
    }
  };
  try {
    walk(root, 0);
  } catch (e) {
    if (e instanceof KnowledgeError) throw e;
    throw new KnowledgeError(
      "Impossibile leggere tutti i file. Verifica i permessi e riprova.",
    );
  }
  return { path: root, files, skipped };
}

export function listSources(db: LocalDatabase, assistantId: string): Row[] {
  db.assistantDirectory(assistantId);
  return db
    .rows("knowledge_sources")
    .filter((s) => s.assistant_id === assistantId)
    .map((s) => ({
      ...s,
      document_count: db.rows("documents").filter((d) => d.source_id === s.id)
        .length,
    }));
}
function invalidate(db: LocalDatabase, doc: Row, error: string | null = null) {
  db.sql.prepare("DELETE FROM document_chunks WHERE document_id=?").run(doc.id);
  return db.put(
    "documents",
    {
      ...doc,
      binding_revision: randomUUID(),
      status: error ? "error" : "queued",
      error,
      chunk_count: 0,
      lease_token: null,
      lease_until: null,
      embedding_model: "pending-local",
    },
    true,
  );
}
export function refreshSource(db: LocalDatabase, id: string) {
  return refreshFolder(db,id);
}

function refreshFolder(db: LocalDatabase, id: string, prepared?: ReturnType<typeof scanFolder>) {
  const source = db.get("knowledge_sources", id);
  if (!source) throw new KnowledgeError("Fonte non trovata.");
  const existing = db.rows("documents").filter((d) => d.source_id === id);
  const commitScan = (apply: () => void) => {
    if (prepared && db.sql.isTransaction) return apply();
    db.transaction(() => {
    const latest = db.rows("documents").filter((d) => d.source_id === id);
    if (JSON.stringify(db.get("knowledge_sources", id)) !== JSON.stringify(source) ||
        JSON.stringify(latest) !== JSON.stringify(existing))
      throw new KnowledgeError("Folder changed during refresh. Retry.");
    apply();
    });
  };
  if (existing.some((d) => d.assistant_id !== source.assistant_id))
    throw new KnowledgeError("Resource outside this assistant.");
  let scan: ReturnType<typeof scanFolder>;
  try {
    scan = prepared ?? scanFolder(db, source.path, source.recursive);
  } catch (e) {
    const error = (e as Error).message;
    commitScan(() => {
      db.put(
        "knowledge_sources",
        {
          ...source,
          status: "unavailable",
          error,
          checked_at: new Date().toISOString(),
        },
        true,
      );
      for (const doc of db.rows("documents").filter((d) => d.source_id === id))
        invalidate(db, doc, error);
    });
    db.syncKnowledgeFiles(source.assistant_id);
    return { source: db.get("knowledge_sources", id), queued: [], removed: 0 };
  }
  const files = scan.files.filter(
    (f) => !(source.excluded_paths ?? []).includes(f.relative_path),
  );
  const others = db
    .rows("documents")
    .filter(
      (d) => d.assistant_id === source.assistant_id && d.source_id !== id,
    );
  if (others.length + files.length > 100) {
    const error =
      "Limite di 100 documenti per assistente raggiunto. Riduci i documenti o scegli una sottocartella.";
    commitScan(() => {
      db.put(
        "knowledge_sources",
        {
          ...source,
          status: "unavailable",
          error,
          checked_at: new Date().toISOString(),
        },
        true,
      );
      for (const doc of existing) invalidate(db, doc, error);
    });
    db.syncKnowledgeFiles(source.assistant_id);
    return { source: db.get("knowledge_sources", id), queued: [], removed: 0 };
  }
  const queued: string[] = [];
  let removed = 0;
  commitScan(() => {
    for (const old of existing) {
      if (!files.some((f) => f.relative_path === old.relative_path)) {
        db.sql.prepare("DELETE FROM documents WHERE id=?").run(old.id);
        removed++;
      }
    }
    for (const file of files) {
      let doc = existing.find((d) => d.relative_path === file.relative_path);
      if (!doc) {
        doc = db.put("documents", {
          tenant_id: LOCAL_USER_ID,
          assistant_id: source.assistant_id,
          source_id: id,
          enabled: source.enabled !== false,
          chat_preference: true,
          title: basename(file.relative_path),
          kind: file.kind,
          relative_path: file.relative_path,
          byte_size: file.byte_size,
          content_hash: file.hash,
          storage_path: null,
        });
      } else if (
        doc.content_hash !== file.hash ||
        source.status === "unavailable"
      ) {
        doc = invalidate(db, {
          ...doc,
          enabled: source.enabled !== false && (doc.chat_preference ?? doc.enabled !== false),
          content_hash: file.hash,
          byte_size: file.byte_size,
          kind: file.kind,
        });
      }
      if (
        doc.enabled !== false &&
        (doc.status === "queued" || doc.status === "error")
      )
        queued.push(doc.id);
    }
    db.put(
      "knowledge_sources",
      {
        ...source,
        path: scan.path,
        status: "connected",
        error: null,
        skipped: scan.skipped,
        checked_at: new Date().toISOString(),
      },
      true,
    );
  });
  if (!prepared) db.syncKnowledgeFiles(source.assistant_id);
  return { source: db.get("knowledge_sources", id), queued, removed };
}
export function connectFolder(
  db: LocalDatabase,
  assistantId: string,
  path: string,
  recursive: boolean,
  sourceId?: string,
  revalidate?: () => void,
) {
  db.assistantDirectory(assistantId);
  const previous = sourceId ? db.get("knowledge_sources", sourceId) : null;
  if (sourceId && (!previous || previous.assistant_id !== assistantId))
    throw new KnowledgeError("Fonte non trovata.");
  const scan = scanFolder(db, path, recursive, revalidate);
  // Overlapping sources would import the same file more than once into one assistant.
  for (const other of listSources(db, assistantId)) {
    if (other.id === sourceId) continue;
    if (
      other.path === scan.path ||
      (other.recursive && inside(other.path, scan.path)) ||
      (recursive && inside(scan.path, other.path))
    )
      throw new KnowledgeError(
        "Questa cartella è già collegata, direttamente o tramite una cartella principale.",
      );
  }
  const otherDocs = db
    .rows("documents")
    .filter(
      (d) =>
        d.assistant_id === assistantId &&
        (!sourceId || d.source_id !== sourceId),
    );
  if (otherDocs.length + scan.files.length > 100)
    throw new KnowledgeError(
      "Limite di 100 documenti per assistente raggiunto.",
    );
  const result = db.transaction(() => {
    revalidate?.();
    if (sourceId && JSON.stringify(db.get("knowledge_sources", sourceId)) !== JSON.stringify(previous))
      throw new KnowledgeError("Folder changed during connection. Retry.");
    const source = db.put(
    "knowledge_sources",
    {
      ...previous,
      id: sourceId ?? randomUUID(),
      tenant_id: LOCAL_USER_ID,
      assistant_id: assistantId,
      path: scan.path,
      recursive,
      status: "unavailable",
      excluded_paths: previous?.excluded_paths ?? [],
      checked_at: null,
    },
    !!previous,
  );
    // Keep an approved scan and its association in the same guarded change.
    return revalidate ? { linked: refreshFolder(db,source.id,scan) } : { id: source.id };
  });
  if (result.linked) {
    db.syncKnowledgeFiles(assistantId);
    return result.linked;
  }
  return refreshSource(db, result.id);
}
export function readLinkedDocument(db: LocalDatabase, doc: Row) {
  const stored = db.get("documents", doc.id);
  if (!stored || stored.source_id !== doc.source_id ||
      stored.binding_revision !== doc.binding_revision || stored.content_hash !== doc.content_hash ||
      stored.assistant_id !== doc.assistant_id || stored.relative_path !== doc.relative_path)
    throw new KnowledgeError("Percorso documento non valido.");
  const source = db.get("knowledge_sources", doc.source_id);
  if (
    !source ||
    source.assistant_id !== doc.assistant_id ||
    source.enabled === false ||
    source.status !== "connected"
  )
    throw new KnowledgeError("Cartella non disponibile. Aggiorna la fonte.");
  const root = realpathSync(source.path);
  if (root !== source.path)
    throw new KnowledgeError(
      "Il percorso della cartella è cambiato. Aggiorna la fonte.",
    );
  const path = resolve(root, doc.relative_path);
  // Revalidate every component; a linked file or directory must never become an escape path.
  if (!inside(root, path) || path === root)
    throw new KnowledgeError("Percorso documento non valido.");
  let current = root;
  for (const part of relative(root, path).split(sep)) {
    current = join(current, part);
    if (lstatSync(current).isSymbolicLink())
      throw new KnowledgeError("I collegamenti simbolici non sono supportati.");
  }
  const stat = lstatSync(path);
  if (
    !stat.isFile() ||
    !stat.size ||
    stat.size > MAX_FILE_BYTES ||
    !inside(root, realpathSync(path))
  )
    throw new KnowledgeError("File non disponibile o troppo grande.");
  const bytes = readFileSync(path);
  if (fingerprint(bytes) !== doc.content_hash)
    throw new KnowledgeError(
      "Il documento è cambiato. Premi Aggiorna adesso sulla cartella.",
    );
  return bytes;
}
export function removeLocalDocument(
  db: LocalDatabase,
  id: string,
  deleteCopy: boolean,
) {
  const doc = db.get("documents", id);
  if (!doc) throw new KnowledgeError("Documento non trovato.");
  if (deleteCopy && doc.storage_path) {
    rmSync(db.filePath(doc.storage_path), { force: true });
    if (doc.storage_path.startsWith("projects/"))
      rmSync(resolve(db.filePath(doc.storage_path), ".."), {
        recursive: true,
        force: true,
      });
  }
  db.transaction(() => {
    if (doc.source_id) {
      const source = db.get("knowledge_sources", doc.source_id);
      if (source)
        db.put(
          "knowledge_sources",
          {
            ...source,
            excluded_paths: [
              ...new Set([...(source.excluded_paths ?? []), doc.relative_path]),
            ],
          },
          true,
        );
    }
    db.sql.prepare("DELETE FROM documents WHERE id=?").run(id);
  });
  db.syncKnowledgeFiles(doc.assistant_id);
}
export function disconnectFolder(db: LocalDatabase, id: string) {
  const source = db.get("knowledge_sources", id);
  if (!source) throw new KnowledgeError("Fonte non trovata.");
  db.transaction(() => {
    for (const doc of db.rows("documents").filter((d) => d.source_id === id))
      db.sql.prepare("DELETE FROM documents WHERE id=?").run(doc.id);
    db.sql.prepare("DELETE FROM knowledge_sources WHERE id=?").run(id);
  });
  db.syncKnowledgeFiles(source.assistant_id);
}
// A failed hash update can leave bytes on disk despite SQLite rollback.
// A fresh upload has never created its dedicated document directory.
function unusedUploadPath(db: LocalDatabase, doc: Row) {
  try {
    const path = db.managedPath(doc.assistant_id, doc.id, doc.title, doc.kind);
    if (path !== doc.storage_path) return false;
    let parent = db.directory;
    if (!lstatSync(parent).isDirectory()) return false;
    for (const part of path.split("/").slice(0, -1)) {
      parent = join(parent, part);
      // Only ENOENT proves absence. A dangling link is an existing entry.
      const stat = lstatSync(parent, { throwIfNoEntry: false });
      if (!stat) return true;
      if (!stat.isDirectory()) return false;
    }
  } catch {
    // Invalid layout, inaccessible storage or other uncertainty.
  }
  return false;
}

// Called inside BEGIN IMMEDIATE for both first writes and implicit disposal.
// The revision includes the assistant, its project and their generations.
function uploadDraft(db: LocalDatabase, id: string, revision?: string) {
  const snapshot = db.documentSnapshot(id);
  const doc = snapshot.doc;
  if (
    !doc ||
    doc.id !== id ||
    doc.tenant_id !== LOCAL_USER_ID ||
    !doc.input_revision ||
    (revision !== undefined && snapshot.revision !== revision) ||
    (doc.enabled !== undefined && doc.enabled !== true) ||
    doc.status !== "queued" ||
    doc.attempts !== 0 ||
    doc.error !== null ||
    doc.lease_token !== null ||
    doc.lease_until !== null ||
    doc.lease_revision != null ||
    doc.lease_profile != null ||
    doc.source_id != null ||
    doc.relative_path != null ||
    doc.source_url != null ||
    doc.binding_revision != null ||
    doc.resolved_url != null ||
    doc.fetched_at != null ||
    doc.raw_text != null ||
    doc.content_hash != null ||
    doc.import_revision != null ||
    doc.chunk_count !== 0 ||
    doc.embedding_model !== "pending-local" ||
    !unusedUploadPath(db, doc)
  )
    return null;
  if (
    db.sql
      .prepare("SELECT 1 FROM document_chunks WHERE document_id=? LIMIT 1")
      .get(id)
  )
    return null;
  // Structured tables are lazy. Every mapping and relationship depends on
  // a dataset, including those hidden from normal ready-only queries.
  if (
    db.sql
      .prepare("SELECT 1 FROM sqlite_schema WHERE name='structured_datasets'")
      .get() &&
    db.sql
      .prepare("SELECT 1 FROM structured_datasets WHERE document_id=? LIMIT 1")
      .get(id)
  )
    return null;
  return doc;
}

export function discardEmptyUpload(
  db: LocalDatabase,
  id: string,
  revision: string,
) {
  const owner = db.transaction(() => {
    const draft = uploadDraft(db, id, revision);
    if (!draft) return;
    db.sql.prepare("DELETE FROM documents WHERE id=?").run(id);
    return draft.assistant_id;
  });
  if (owner) db.syncKnowledgeFiles(owner);
}

export function saveImportedFile(
  db: LocalDatabase,
  id: string,
  bytes: Uint8Array,
  expectedRevision?: string | (() => string),
) {
  const result = db.transaction(() => {
    // A host-approved local copy can create and finalize its draft atomically.
    const expected = typeof expectedRevision === "function" ? expectedRevision() : expectedRevision;
    const doc = uploadDraft(db, id, expected);
    if (!doc)
      throw new KnowledgeError("File already imported or draft changed.");
    if (!bytes.length || bytes.length !== doc.byte_size)
      throw new KnowledgeError("File incompleto.");
    const hash = fingerprint(bytes);
    const duplicate = db.rows("documents").find((d) => {
      if (d.id === id || d.assistant_id !== doc.assistant_id || !d.storage_path)
        return false;
      if (d.content_hash) return d.content_hash === hash;
      return (
        existsSync(db.filePath(d.storage_path)) &&
        fingerprint(readFileSync(db.filePath(d.storage_path))) === hash
      );
    });
    if (duplicate) {
      db.sql.prepare("DELETE FROM documents WHERE id=?").run(id);
      return { id: duplicate.id, duplicate: true, owner: doc.assistant_id };
    }
    db.saveFile(doc.storage_path, bytes);
    db.put("documents", { ...doc, content_hash: hash }, true);
    return { id, duplicate: false, owner: doc.assistant_id };
  });
  db.syncKnowledgeFiles(result.owner);
  return { id: result.id, duplicate: result.duplicate };
}

// Re-enabling a resource must not revive work admitted before revocation.
function knowledgeUseState(doc: Row, enabled: boolean) {
  return !enabled && doc.status === "processing"
    ? { enabled, status: "queued", lease_token: null, lease_until: null }
    : { enabled };
}

export function setKnowledgeUse(
  db: LocalDatabase,
  assistantId: string,
  targets: { kind: "folder" | "document"; id: string }[],
  enabled: boolean,
  revalidate?: () => void,
) {
  db.assistantDirectory(assistantId);
  db.transaction(() => {
    revalidate?.();
    for (const { kind, id } of targets) {
      const table = kind === "folder" ? "knowledge_sources" : "documents";
      const source = db.get(table, id);
      if (!source || source.assistant_id !== assistantId)
        throw new KnowledgeError("Resource outside this assistant.");
      if (kind === "folder") {
        db.put(table, { ...source, enabled }, true);
        for (const doc of db
          .rows("documents")
          .filter(
            (d) => d.source_id === id && d.assistant_id === assistantId,
          )) {
          const preference = doc.chat_preference ?? doc.enabled !== false;
          db.put(
            "documents",
            {
              ...doc,
              chat_preference: preference,
              ...knowledgeUseState(doc, enabled && preference),
            },
            true,
          );
        }
      } else {
        const parent = source.source_id
          ? db.get("knowledge_sources", source.source_id)
          : null;
        db.put(
          table,
          {
            ...source,
            chat_preference: enabled,
            ...knowledgeUseState(source, enabled &&
              (!source.source_id ||
                (parent?.assistant_id === assistantId &&
                  parent.enabled !== false))),
          },
          true,
        );
      }
    }
  });
  db.syncKnowledgeFiles(assistantId);
}
