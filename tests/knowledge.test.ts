import { test } from "node:test";
import assert from "node:assert/strict";
import {
  chmodSync,
  lstatSync,
  readdirSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { LocalDatabase } from "../src/lib/local/database";
import { LOCAL_USER_ID } from "../src/lib/runtime";
import {
  connectFolder,
  disconnectFolder,
  discardEmptyUpload,
  readLinkedDocument,
  refreshSource,
  removeLocalDocument,
  setKnowledgeUse,
  saveImportedFile,
  scanFolder,
} from "../src/lib/local/knowledge";
const profile =
  "ollama/embeddinggemma:latest@" + "a".repeat(64) + ":retrieval-v1";
function fixture() {
  const root = mkdtempSync(join(tmpdir(), "siaas-knowledge-")),
    db = new LocalDatabase(join(root, "data"));
  const project = db.put("projects", {
    tenant_id: LOCAL_USER_ID,
    name: "Project",
  });
  const assistant = db.put("assistants", {
    tenant_id: LOCAL_USER_ID,
    project_id: project.id,
    name: "Assistant",
  });
  const folder = join(root, "manuals");
  mkdirSync(folder);
  return {
    root,
    db,
    project,
    assistant,
    folder,
    close() {
      db.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
function draft(f: ReturnType<typeof fixture>, title: string, text: string) {
  const id = randomUUID();
  return f.db.put("documents", {
    id,
    tenant_id: LOCAL_USER_ID,
    assistant_id: f.assistant.id,
    title,
    kind: "txt",
    byte_size: Buffer.byteLength(text),
    storage_path: f.db.managedPath(f.assistant.id, id, title, "txt"),
  });
}
async function ready(db: LocalDatabase, id: string) {
  const { data: token } = await db.rpc("claim_document_local", {
    target_document: id,
    target_profile: profile,
  });
  assert.equal(
    (
      await db.rpc("complete_document_local", {
        target_document: id,
        target_profile: profile,
        token,
        chunks: [
          {
            content: "Indexed knowledge",
            embedding: Array.from({ length: 768 }, (_, i) => (i === 0 ? 1 : 0)),
          },
        ],
      })
    ).error,
    null,
  );
}
test("duplicate upload retry cannot discard a document indexed during transfer", async () => {
  const f = fixture();
  const peer = new LocalDatabase(f.db.directory);
  try {
    const first = draft(f, "first.txt", "aaaa");
    const other = draft(f, "other.txt", "bbbb");
    saveImportedFile(f.db, first.id, Buffer.from("aaaa"));
    saveImportedFile(f.db, other.id, Buffer.from("bbbb"));
    const { revision } = f.db.documentSnapshot(first.id);
    await ready(peer, first.id);
    const before = peer.get("documents", first.id);
    const chunks = peer.rows("document_chunks");
    assert.equal(chunks.length, 1);
    assert.throws(
      () => saveImportedFile(f.db, first.id, Buffer.from("bbbb"), revision!),
      /already imported/,
    );
    assert.deepEqual(peer.get("documents", first.id), before);
    assert.deepEqual(peer.rows("document_chunks"), chunks);
    assert.equal(readFileSync(f.db.filePath(first.storage_path), "utf8"), "aaaa");
  } finally {
    peer.close();
    f.close();
  }
});
test("managed copies retain originals, avoid collisions, deduplicate content and distinguish removal from deletion", () => {
  const f = fixture();
  try {
    const original = join(f.folder, "notes.txt");
    writeFileSync(original, "first");
    const one = draft(f, "notes.txt", "first");
    saveImportedFile(f.db, one.id, readFileSync(original));
    const two = draft(f, "notes.txt", "second");
    saveImportedFile(f.db, two.id, Buffer.from("second"));
    assert.notEqual(one.storage_path, two.storage_path);
    assert.match(
      one.storage_path,
      new RegExp(
        `projects/${f.project.id}/assistants/${f.assistant.id}/documents/`,
      ),
    );
    const duplicate = draft(f, "renamed.txt", "first");
    assert.deepEqual(
      saveImportedFile(f.db, duplicate.id, Buffer.from("first")),
      { id: one.id, duplicate: true },
    );
    assert.equal(f.db.get("documents", duplicate.id), null);
    removeLocalDocument(f.db, one.id, false);
    assert(existsSync(f.db.filePath(one.storage_path)));
    removeLocalDocument(f.db, two.id, true);
    assert(!existsSync(f.db.filePath(two.storage_path)));
    assert.equal(readFileSync(original, "utf8"), "first");
    assert.throws(() => f.db.filePath("projects/../../secret"));
  } finally {
    f.close();
  }
});
test("legacy files migrate on restart, preserving IDs, chunks and download links", async () => {
  const f = fixture();
  try {
    const id = randomUUID(),
      oldPath = `${LOCAL_USER_ID}/${f.assistant.id}/${id}.txt`;
    f.db.put("documents", {
      id,
      tenant_id: LOCAL_USER_ID,
      assistant_id: f.assistant.id,
      title: "Manual.txt",
      kind: "txt",
      storage_path: oldPath,
    });
    f.db.saveFile(oldPath, Buffer.from("legacy bytes"));
    await ready(f.db, id);
    const reopened = new LocalDatabase(f.db.directory);
    try {
      const doc = reopened.get("documents", id)!;
      assert(doc.storage_path.startsWith("projects/"));
      assert.equal(
        readFileSync(reopened.filePath(doc.storage_path), "utf8"),
        "legacy bytes",
      );
      assert.equal(doc.status, "ready");
      assert.equal(reopened.rows("document_chunks").length, 1);
      assert.equal(
        (
          await reopened.storage
            .from("documents")
            .fileUrl(doc.storage_path)
        ).data.url,
        `/api/local/files/${id}`,
      );
      assert(
        existsSync(
          join(reopened.assistantDirectory(f.assistant.id), "sources.json"),
        ),
      );
    } finally {
      reopened.close();
    }
  } finally {
    f.close();
  }
});
test("folder refresh detects additions/changes/deletions, rejects stale indexing, and disconnect preserves originals", async () => {
  const f = fixture();
  try {
    writeFileSync(join(f.folder, "a.txt"), "one");
    mkdirSync(join(f.folder, "sub"));
    writeFileSync(join(f.folder, "sub", "b.md"), "two");
    assert.equal(scanFolder(f.db, f.folder, false).files.length, 1);
    const linked = connectFolder(f.db, f.assistant.id, f.folder, true),
      sourceId = linked.source!.id;
    assert.equal(linked.queued.length, 2);
    const doc = f.db.rows("documents").find((d) => d.title === "a.txt")!;
    assert.equal(doc.storage_path, null);
    assert.equal(readLinkedDocument(f.db, doc).toString(), "one");
    await ready(f.db, doc.id);
    assert.equal(refreshSource(f.db, sourceId).queued.includes(doc.id), false);
    writeFileSync(join(f.folder, "a.txt"), "changed");
    assert.throws(() => readLinkedDocument(f.db, doc), /cambiato/);
    refreshSource(f.db, sourceId);
    assert.equal(f.db.get("documents", doc.id)!.status, "queued");
    assert.equal(f.db.rows("document_chunks").length, 0);
    const claim = await f.db.rpc("claim_document_local", {
      target_document: doc.id,
      target_profile: profile,
    });
    writeFileSync(join(f.folder, "a.txt"), "changed again");
    refreshSource(f.db, sourceId);
    assert(
      (
        await f.db.rpc("complete_document_local", {
          target_document: doc.id,
          target_profile: profile,
          token: claim.data,
          chunks: [],
        })
      ).error,
    );
    rmSync(join(f.folder, "sub", "b.md"));
    writeFileSync(join(f.folder, "new.md"), "new");
    assert.equal(refreshSource(f.db, sourceId).removed, 1);
    disconnectFolder(f.db, sourceId);
    assert.equal(f.db.rows("documents").length, 0);
    assert.equal(
      readFileSync(join(f.folder, "a.txt"), "utf8"),
      "changed again",
    );
  } finally {
    f.close();
  }
});
test("unavailable folders stop contributing; reconnect, exclusions and assistant isolation are preserved", async () => {
  const f = fixture();
  try {
    writeFileSync(join(f.folder, "a.txt"), "one");
    const source = connectFolder(f.db, f.assistant.id, f.folder, false).source!;
    const other = f.db.put("assistants", {
      tenant_id: LOCAL_USER_ID,
      project_id: f.project.id,
      name: "Other",
    });
    connectFolder(f.db, other.id, f.folder, false);
    const doc = f.db
      .rows("documents")
      .find((d) => d.assistant_id === f.assistant.id)!;
    await ready(f.db, doc.id);
    renameSync(f.folder, f.folder + "-moved");
    assert.equal(refreshSource(f.db, source.id).source!.status, "unavailable");
    assert.equal(f.db.get("documents", doc.id)!.status, "error");
    assert.equal(f.db.rows("document_chunks").length, 0);
    connectFolder(f.db, f.assistant.id, f.folder + "-moved", false, source.id);
    assert.equal(f.db.get("documents", doc.id)!.status, "queued");
    removeLocalDocument(f.db, doc.id, true);
    refreshSource(f.db, source.id);
    assert.equal(
      f.db.rows("documents").filter((d) => d.assistant_id === f.assistant.id)
        .length,
      0,
    );
    assert.equal(
      f.db.rows("documents").filter((d) => d.assistant_id === other.id).length,
      1,
    );
    assert(existsSync(join(f.folder + "-moved", "a.txt")));
  } finally {
    f.close();
  }
});
test("folder boundaries reject overlap, managed data, traversal and symbolic links", () => {
  const f = fixture();
  try {
    mkdirSync(join(f.folder, "sub"));
    writeFileSync(join(f.folder, "a.txt"), "one");
    const secret = join(f.root, "outside.txt");
    writeFileSync(secret, "secret");
    symlinkSync(secret, join(f.folder, "shortcut.txt"));
    assert.equal(scanFolder(f.db, f.folder, true).files.length, 1);
    const source = connectFolder(f.db, f.assistant.id, f.folder, true).source!;
    assert.throws(
      () => connectFolder(f.db, f.assistant.id, join(f.folder, "sub"), false),
      /già collegata/,
    );
    assert.throws(() => scanFolder(f.db, f.db.directory, true), /esterna/);
    const doc = f.db.rows("documents")[0];
    assert.throws(
      () =>
        readLinkedDocument(f.db, { ...doc, relative_path: "../outside.txt" }),
      /non valido/,
    );
    rmSync(join(f.folder, "a.txt"));
    symlinkSync(secret, join(f.folder, "a.txt"));
    assert.throws(() => readLinkedDocument(f.db, doc), /simbolici/);
    disconnectFolder(f.db, source.id);
    assert.equal(readFileSync(secret, "utf8"), "secret");
  } finally {
    f.close();
  }
});

test("folder toggles preserve child choices, new files and transaction ownership", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.folder, "first.txt"), "Keep this file");
    const folder = connectFolder(f.db, f.assistant.id, f.folder, false).source!;
    const child = f.db.rows("documents")[0];
    const toggle = (kind:"document"|"folder",id:string,enabled:boolean) =>
      setKnowledgeUse(f.db,f.assistant.id,[{kind,id}],enabled);
    toggle("document", child.id, false);
    toggle("folder", folder.id, false);
    writeFileSync(join(f.folder,"second.txt"), "Keep this too");
    refreshSource(f.db,folder.id);
    const second = f.db.rows("documents").find(doc=>doc.title === "second.txt")!;
    assert.equal(second.enabled,false);
    toggle("folder", folder.id, true);
    assert.equal(f.db.get("documents",child.id)?.enabled,false);
    assert.equal(f.db.get("documents",second.id)?.enabled,true);
    const other = f.db.put("assistants",{tenant_id:LOCAL_USER_ID,project_id:f.project.id,name:"Other"});
    const foreign = f.db.put("documents",{tenant_id:LOCAL_USER_ID,assistant_id:other.id,title:"Private"});
    assert.throws(()=>setKnowledgeUse(f.db,f.assistant.id,[{kind:"document",id:second.id},{kind:"document",id:foreign.id}],false),/outside/);
    assert.equal(f.db.get("documents",second.id)?.enabled,true);
    assert.equal(readLinkedDocument(f.db,child).toString(),"Keep this file");
  } finally {f.close();}
});

test("RC7 rollback refresh cannot override a disabled folder on return", async () => {
  const f = fixture();
  try {
    writeFileSync(join(f.folder, "later.txt"), "added by older version");
    writeFileSync(join(f.folder, "excluded.txt"), "pre-existing exclusion");
    const { source } = connectFolder(f.db, f.assistant.id, f.folder, false);
    const docs = f.db.rows("documents");
    const child = docs.find(d => d.relative_path === "later.txt")!;
    const excluded = docs.find(d => d.id !== child.id)!;
    const set = (kind: "document" | "folder", id: string, value: boolean) =>
      setKnowledgeUse(f.db, f.assistant.id, [{ kind, id }], value);
    set("document", excluded.id, false);
    set("folder", source!.id, false);
    // RC7 refresh stored newly discovered children without either field.
    f.db.sql.prepare("UPDATE documents SET body=json_remove(body,'$.enabled','$.chat_preference') WHERE id=?").run(child.id);
    const raw = () => f.db.sql.prepare("SELECT body FROM documents WHERE id=?").get(child.id)!.body;
    const before = raw();
    assert.deepEqual(refreshSource(f.db, source!.id).queued, []);
    assert.equal(f.db.get("documents", child.id)!.enabled, false);
    const claim = await f.db.rpc("claim_document_local", {target_document: child.id, target_profile: profile});
    assert.equal(claim.error, null);
    assert.equal(claim.data, null);
    assert.equal(raw(), before);
    set("folder", source!.id, true);
    assert.equal(f.db.get("documents", child.id)!.enabled, true);
    assert.equal(f.db.get("documents", excluded.id)!.enabled, false);
  } finally { f.close(); }
});

test("structured reads also respect a folder disabled before an RC7 refresh", async () => {
  const { datasets, importStructured } = await import("../src/lib/structured/store");
  const f = fixture();
  try {
    writeFileSync(join(f.folder, "later.csv"), "Key,Name\n1,Alpha\n2,Beta\n");
    const { source } = connectFolder(f.db, f.assistant.id, f.folder, false);
    const [child] = f.db.rows("documents");
    assert.equal((await importStructured(f.db, child.id)).ok, true);
    assert.equal(datasets(f.db, f.assistant.id).length, 1);
    setKnowledgeUse(f.db, f.assistant.id, [{kind: "folder", id: source!.id}], false);
    f.db.sql.prepare("UPDATE documents SET body=json_remove(body,'$.enabled','$.chat_preference') WHERE id=?").run(child.id);
    assert.equal(datasets(f.db, f.assistant.id).length, 0);
    setKnowledgeUse(f.db, f.assistant.id, [{kind: "folder", id: source!.id}], true);
    assert.equal(datasets(f.db, f.assistant.id).length, 1);
  } finally { f.close(); }
});

test("parent exclusion blocks direct linked reads, even from a cached descriptor", () => {
  const f = fixture();
  try {
    writeFileSync(join(f.folder, "notes.txt"), "linked");
    const { source } = connectFolder(f.db, f.assistant.id, f.folder, false);
    const [doc] = f.db.rows("documents");
    const toggle = (enabled: boolean) => setKnowledgeUse(f.db, f.assistant.id,
      [{kind:"folder", id:source!.id}], enabled);
    toggle(false);
    assert.throws(() => readLinkedDocument(f.db, doc));
    assert.deepEqual(refreshSource(f.db, source!.id).queued, []);
    toggle(true);
    assert.equal(readLinkedDocument(f.db, doc).toString(), "linked");
    const other = f.db.put("assistants", {tenant_id: LOCAL_USER_ID, project_id:f.project.id, name:"Other"});
    f.db.put("knowledge_sources", {...source, assistant_id:other.id}, true);
    assert.equal(f.db.get("documents", doc.id)!.enabled, false);
    assert.throws(() => readLinkedDocument(f.db, doc));
    assert.throws(() => refreshSource(f.db, source!.id), /outside/);
    assert(f.db.get("documents", doc.id));
    f.db.sql.prepare("DELETE FROM knowledge_sources WHERE id=?").run(source!.id);
    assert.equal(f.db.get("documents", doc.id)!.enabled, false);
    assert.throws(() => readLinkedDocument(f.db, doc));
  } finally { f.close(); }
});

test("disabling a folder cancels outstanding index claims across re-enablement", async () => {
  const f = fixture();
  try {
    writeFileSync(join(f.folder, "notes.txt"), "linked");
    const { source } = connectFolder(f.db, f.assistant.id, f.folder, false);
    const [doc] = f.db.rows("documents");
    const args = {target_document:doc.id,target_profile:profile};
    const claim = await f.db.rpc("claim_document_local",args);
    assert(claim.data);
    const complete = () => f.db.rpc("complete_document_local",{...args,token:claim.data,
      chunks:[{content:"Indexed knowledge", embedding:Array(768).fill(1)}]});
    const toggle = (enabled: boolean) => setKnowledgeUse(f.db, f.assistant.id,
      [{kind:"folder",id:source!.id}],enabled);
    toggle(false);
    assert((await complete()).error);
    toggle(true);
    assert((await complete()).error);
    assert.equal(f.db.rows("document_chunks").length,0);
    assert.deepEqual(refreshSource(f.db,source!.id).queued,[doc.id]);
    await ready(f.db,doc.id);
    const { retrieveAssistantSources } = await import("../src/lib/local/assistant-research");
    const retrieve = () => retrieveAssistantSources({db:f.db, assistantId:f.assistant.id,
      question:"Indexed knowledge",embeddingProfile:null,signal:new AbortController().signal});
    assert.equal((await retrieve()).length,1);
    toggle(false);
    assert.deepEqual(await retrieve(),[]);
    toggle(true);
    assert.equal((await retrieve()).length,1);
  } finally { f.close(); }
});

test("a disabled linked spreadsheet cannot be imported or overwrite mapping state", async () => {
  const f = fixture();
  try {
    const { importStructured, datasets, updateMapping } = await import("../src/lib/structured/store");
    writeFileSync(join(f.folder, "orders.csv"), "Key,Name\n101,One\n102,Two\n");
    const { source } = connectFolder(f.db, f.assistant.id, f.folder, false);
    const [doc] = f.db.rows("documents");
    const toggle = (enabled: boolean) => setKnowledgeUse(f.db, f.assistant.id,
      [{kind:"folder",id:source!.id}], enabled);
    toggle(false);
    await assert.rejects(importStructured(f.db, doc.id));
    assert.equal(f.db.get("documents", doc.id)!.status,"queued");
    toggle(true);
    await importStructured(f.db, doc.id);
    const [set] = datasets(f.db,f.assistant.id);
    updateMapping(f.db,f.assistant.id,set.id,{...set.mapping,confirmed:true});
    const before = datasets(f.db,f.assistant.id);
    toggle(false);
    await assert.rejects(importStructured(f.db,doc.id));
    assert.deepEqual(datasets(f.db,f.assistant.id),[]);
    toggle(true);
    assert.deepEqual(datasets(f.db,f.assistant.id),before);
  } finally { f.close(); }
});

test("revoked imports cannot replace mappings after a folder is re-enabled", async () => {
  const { importStructured, datasets, updateMapping, inspectDatasets, saveRelationship, relations } =
    await import("../src/lib/structured/store");
  const f = fixture();
  try {
    const { db, assistant, folder } = f;
    for (const name of ["orders", "stock"])
      writeFileSync(join(folder, name + ".csv"), "Key,Name\n101,One\n102,Two\n");
    const { source } = connectFolder(db, assistant.id, folder, false);
    const [doc, other] = db.rows("documents");
    const toggle = (enabled: boolean) =>
      setKnowledgeUse(db, assistant.id, [{ kind: "folder", id: source!.id }], enabled);
    const pending = importStructured(db, doc.id);
    toggle(false);
    toggle(true);
    await assert.rejects(pending);
    assert.deepEqual(datasets(db, assistant.id), []);
    assert.equal(db.get("documents", doc.id)?.status, "queued");
    for (const d of [doc, other]) await importStructured(db, d.id);
    for (const d of datasets(db, assistant.id))
      updateMapping(db, assistant.id, d.id, { ...d.mapping, confirmed: true });
    const [left, right] = inspectDatasets(db, assistant.id);
    saveRelationship(db, assistant.id, {
      leftDataset: left.id, leftColumn: left.columns[0].id,
      rightDataset: right.id, rightColumn: right.columns[0].id,
      cardinality: "one-to-one",
    });
    const before = [datasets(db, assistant.id), relations(db, assistant.id)];
    toggle(false);
    assert.deepEqual(datasets(db, assistant.id), []);
    assert.throws(() => updateMapping(db, assistant.id, left.id, {}), /not found/);
    toggle(true);
    refreshSource(db, source!.id);
    assert.deepEqual([datasets(db, assistant.id), relations(db, assistant.id)], before);
  } finally { f.close(); }
});

test("replacing the linked folder invalidates even a byte-identical import", async () => {
  const { importStructured, datasets } = await import("../src/lib/structured/store");
  const f = fixture();
  try {
    const second = join(f.root, "second");
    mkdirSync(second);
    for (const folder of [f.folder, second])
      writeFileSync(join(folder, "sheet.csv"), "Key,Name\n101,One\n102,Two\n");
    const { source } = connectFolder(f.db, f.assistant.id, f.folder, false);
    const [doc] = f.db.rows("documents");
    const pending = importStructured(f.db, doc.id);
    connectFolder(f.db, f.assistant.id, second, false, source!.id);
    await assert.rejects(pending);
    assert.throws(() => readLinkedDocument(f.db, doc));
    assert.deepEqual(datasets(f.db, f.assistant.id), []);
    assert((await importStructured(f.db, doc.id)).ok);
  } finally { f.close(); }
});

test("a lease expires without reclaim and cannot survive an ownership round trip", async () => {
  for (const change of ["expiry", "owner", "project"]) {
    const f = fixture();
    try {
      const { db, assistant, folder } = f;
      writeFileSync(join(folder, "a.txt"), "Indexed knowledge");
      const source = connectFolder(db, assistant.id, folder, false).source!;
      const [doc] = db.rows("documents");
      const args = { target_document: doc.id, target_profile: profile };
      const token = (await db.rpc("claim_document_local", args)).data;
      assert(token);
      const project = db.put("projects", { tenant_id: LOCAL_USER_ID, name: "Other" });
      if (change === "owner") {
        const other = db.put("assistants", { tenant_id: LOCAL_USER_ID, project_id: project.id, name: "Other" });
        db.put("knowledge_sources", { ...source, assistant_id: other.id }, true);
        db.put("knowledge_sources", source, true);
      } else if (change === "project") {
        db.put("assistants", { ...assistant, project_id: project.id }, true);
        db.put("assistants", assistant, true);
      } else {
        db.put("documents", { ...db.get("documents", doc.id), lease_until: new Date(0).toISOString() }, true);
      }
      const result = await db.rpc("complete_document_local", {
        ...args, token, chunks: [{ content: "Stale", embedding: Array(768).fill(1) }],
      });
      assert(result.error);
      assert.deepEqual(db.rows("document_chunks"), []);
    } finally { f.close(); }
  }
});

test("late failure, lease substitution, profile mismatch and pre-claim revocation", async () => {
  const f = fixture();
  const {db,assistant,folder} = f;
  const peer = new LocalDatabase(db.directory);
  try {
    writeFileSync(join(folder,"data.txt"),"Original");
    const {source} = connectFolder(db,assistant.id,folder,false);
    const [doc] = db.rows("documents");
    const args = {target_document:doc.id,target_profile:profile};
    const revision = db.documentRevision(doc);
    for(const enabled of [false,true]) setKnowledgeUse(peer,assistant.id,[{kind:"folder",id:source!.id}],enabled);
    assert.equal((await db.rpc("claim_document_local",{...args,expected_revision:revision})).data,null);
    const token = (await db.rpc("claim_document_local",args)).data;
    assert(token);
    const fail = (target_profile = profile) => db.rpc("fail_document_local",{...args,target_profile,token,error:"late"});
    assert((await fail(profile.replace("a".repeat(64),"b".repeat(64)))).error);
    peer.put("documents",{...peer.get("documents",doc.id),lease_until:new Date(0).toISOString()},true);
    assert((await fail()).error);
    assert.equal(peer.get("documents",doc.id)?.status,"processing");
    const next = (await peer.rpc("claim_document_local",args)).data;
    assert(next && next !== token);
    assert((await fail()).error);
    assert.equal((await peer.rpc("complete_document_local",{...args,token:next,chunks:[{content:"new",embedding:Array(768).fill(1)}]})).error,null);
    assert((await fail()).error);
    assert.equal(db.get("documents",doc.id)?.status,"ready");
    assert.equal(db.rows("document_chunks")[0].content,"new");
  } finally {peer.close();f.close()}
});

test("legacy records, recreated IDs, aborted imports and two simultaneous parser failures",async()=>{
  const {importStructured,datasets}=await import("../src/lib/structured/store");
  const f=fixture(), {db,folder,assistant}=f;
  const peer=new LocalDatabase(db.directory);
  try {
    writeFileSync(join(folder,"broken.xlsx"),"not a workbook");
    writeFileSync(join(folder,"data.csv"),"Key,Name\n1,Alpha\n2,Beta\n");
    connectFolder(db,assistant.id,folder,false);
    for (const [table,field] of [["documents","input_revision"],["assistants","project_revision"],["knowledge_sources","link_revision"]])
      db.sql.exec("UPDATE "+table+" SET body=json_remove(body,'$."+field+"')");
    const [bad,doc]=db.rows("documents").sort((a,b)=>a.title.localeCompare(b.title));
    for(let i=0;i<2;i++){
      const before=db.sql.prepare("SELECT revision FROM approval_revisions WHERE project_id=?").get(f.project.id)!;
      const results=await Promise.allSettled([importStructured(db,bad.id),importStructured(peer,bad.id)]);
      assert(results.every(r=>r.status==="rejected"));
      const after=db.sql.prepare("SELECT revision FROM approval_revisions WHERE project_id=?").get(f.project.id)!;
      assert.equal(Number(after.revision)-Number(before.revision),1);
      assert.equal(db.get("documents",bad.id)?.status,"error");
    }
    const pending=importStructured(db,doc.id);
    peer.sql.prepare("DELETE FROM documents WHERE id=?").run(doc.id);
    peer.put("documents",doc);
    await assert.rejects(pending);
    const abort = new AbortController();
    const cancelled=importStructured(db,doc.id,abort.signal);
    abort.abort();
    await assert.rejects(cancelled);
    assert.equal(db.get("documents",doc.id)?.status,"queued");
    assert((await importStructured(peer,doc.id)).ok);
    assert.equal(datasets(db,assistant.id).length,1);
  } finally {peer.close();f.close()}
});

test("revoked web refresh and upload never modify the new generation", async()=>{
  const {registerWebSource,setWebSourceEnabled,saveWebKnowledge}=await import("../src/lib/local/web-knowledge");
  const f=fixture(),{db,assistant}=f;
  try{
    const web=registerWebSource(db,assistant.id,"https://example.com/data");
    const pending=saveWebKnowledge(db,assistant.id,{documentId:web.id},async()=>({
      url:web.source_url,links:[],title:"late",content:"late",fetchedAt:new Date().toISOString()
    }));
    for(const enabled of [false,true]) setWebSourceEnabled(db,assistant.id,web.id,enabled);
    await assert.rejects(pending);
    assert.equal(db.get("documents",web.id)?.raw_text,null);
    const file=draft(f,"draft.txt","fresh");
    const revision=db.documentRevision(file);
    for(const enabled of [false,true]) setKnowledgeUse(db,assistant.id,[{kind:"document",id:file.id}],enabled);
    assert.throws(()=>saveImportedFile(db,file.id,Buffer.from("stale"),revision));
    assert(!existsSync(db.filePath(file.storage_path)));
  }finally{f.close()}
});

test("first write, duplicate and cleanup require the same untouched draft", async () => {
  const f = fixture();
  const peer = new LocalDatabase(f.db.directory);
  try {
    const original = draft(f, "first.txt", "same");
    saveImportedFile(f.db, original.id, Buffer.from("same"));
    const refuse = (
      id: string,
      revision = f.db.documentSnapshot(id).revision!,
    ) => {
      const row = peer.get("documents", id);
      assert(row);
      for (const body of ["same", "diff"])
        assert.throws(
          () => saveImportedFile(f.db, id, Buffer.from(body), revision),
          /draft changed/,
        );
      discardEmptyUpload(f.db, id, revision);
      assert.deepEqual(peer.get("documents", id), row);
      assert(!existsSync(f.db.filePath(row.storage_path)));
    };
    const pending = draft(f, "processing.txt", "same");
    const revision = f.db.documentRevision(pending);
    const claim = await peer.rpc("claim_document_local", {
      target_document: pending.id,
      target_profile: profile,
    });
    assert(claim.data);
    refuse(pending.id, revision);
    for (const change of [
      { status: "ready" },
      { status: "error" },
      { attempts: 1 },
      { enabled: false },
      { lease_until: "2001-01-01T00:00:00Z" },
      { lease_token: "residual" },
      { chunk_count: 1 },
      { raw_text: "stored" },
      { content_hash: "stored" },
      { import_revision: randomUUID() },
      { source_id: randomUUID() },
    ]) {
      const row = draft(f, "ineligible.txt", "same");
      peer.put("documents", { ...row, ...change }, true);
      refuse(row.id);
    }
    const indexed = draft(f, "indexed.txt", "same");
    const chunk = peer.put("document_chunks", {
      tenant_id: LOCAL_USER_ID,
      assistant_id: f.assistant.id,
      document_id: indexed.id,
      content: "keep",
    });
    refuse(indexed.id);
    assert.deepEqual(peer.get("document_chunks", chunk.id), chunk);
    const { initStructured } = await import("../src/lib/structured/store");
    initStructured(peer);
    const csv = draft(f, "dataset.txt", "same");
    peer.sql
      .prepare("INSERT INTO structured_datasets VALUES (?,?,?,?)")
      .run(
        randomUUID(),
        f.assistant.id,
        csv.id,
        '{"mapping":{"confirmed":true}}',
      );
    refuse(csv.id);
    assert(
      peer.sql
        .prepare("SELECT 1 FROM structured_datasets WHERE document_id=?")
        .get(csv.id),
    );
    const replaced = draft(f, "replaced.txt", "same");
    const old = f.db.documentRevision(replaced);
    peer.sql.prepare("DELETE FROM documents WHERE id=?").run(replaced.id);
    peer.put("documents", replaced);
    refuse(replaced.id, old);
    const moved = draft(f, "owner.txt", "same");
    const admitted = f.db.documentRevision(moved);
    const project = peer.put("projects", {
      tenant_id: LOCAL_USER_ID,
      name: "Other",
    });
    for (const project_id of [project.id, f.project.id])
      peer.put("assistants", { ...f.assistant, project_id }, true);
    refuse(moved.id, admitted);
  } finally {
    peer.close();
    f.close();
  }
});

test("aborted hash update preserves bytes, including when storage goes offline", async () => {
  const f = fixture();
  const peer = new LocalDatabase(f.db.directory);
  try {
    const original = draft(f, "original.txt", "same");
    saveImportedFile(f.db, original.id, Buffer.from("same"));
    const row = draft(f, "aborted.txt", "keep");
    const path = f.db.filePath(row.storage_path);
    const revision = f.db.documentRevision(row);
    f.db.sql.exec(
      "CREATE TEMP TRIGGER abort_hash BEFORE UPDATE ON documents BEGIN SELECT RAISE(ABORT,'hash abort'); END",
    );
    try {
      assert.throws(
        () => saveImportedFile(f.db, row.id, Buffer.from("keep"), revision),
        /hash abort/,
      );
    } finally {
      f.db.sql.exec("DROP TRIGGER abort_hash");
    }
    assert.deepEqual(peer.get("documents", row.id), row);
    const check = () => {
      for (const body of ["same", "diff"])
        assert.throws(
          () => saveImportedFile(f.db, row.id, Buffer.from(body), revision),
          /draft changed/,
        );
      discardEmptyUpload(f.db, row.id, revision);
      assert.deepEqual(peer.get("documents", row.id), row);
    };
    check();
    const dir = join(path, "..");
    renameSync(path, join(f.root, "offline"));
    check();
    renameSync(join(f.root, "offline"), path);
    if (process.platform !== "win32" && process.getuid?.() !== 0) {
      chmodSync(dir, 0);
      try {
        assert.throws(() => lstatSync(path), { code: "EACCES" });
        check();
      } finally {
        chmodSync(dir, 0o700);
      }
    }
    assert.equal(readFileSync(path, "utf8"), "keep");
    await ready(peer, row.id);
    const chunks = peer.rows("document_chunks");
    renameSync(dir, dir + ".offline");
    const current = f.db.documentSnapshot(row.id);
    assert.throws(
      () =>
        saveImportedFile(f.db, row.id, Buffer.from("same"), current.revision!),
      /draft changed/,
    );
    discardEmptyUpload(f.db, row.id, current.revision!);
    assert.deepEqual(peer.get("documents", row.id), current.doc);
    assert.deepEqual(peer.rows("document_chunks"), chunks);
  } finally {
    peer.close();
    f.close();
  }
});

test("unexpected upload directory entries never authorize disposal or writes", () => {
  const f = fixture();
  try {
    const original = draft(f, "first.txt", "same");
    saveImportedFile(f.db, original.id, Buffer.from("same"));
    for (const mode of ["file", "empty", "alias", "dangling", "ancestor"]) {
      if (process.platform === "win32" && !["file", "empty"].includes(mode))
        continue;
      const row = draft(f, "target.txt", "same"),
        revision = f.db.documentRevision(row);
      const dir = join(f.db.filePath(row.storage_path), "..");
      if (mode === "file") writeFileSync(dir, "sentinel");
      else if (mode === "empty") mkdirSync(dir);
      else if (mode === "ancestor") {
        const parent = join(dir, "..");
        renameSync(parent, parent + ".old");
        symlinkSync(f.folder, parent);
      } else
        symlinkSync(mode === "alias" ? f.folder : join(f.root, "missing"), dir);
      for (const body of ["same", "diff"])
        assert.throws(
          () => saveImportedFile(f.db, row.id, Buffer.from(body), revision),
          /draft changed/,
        );
      discardEmptyUpload(f.db, row.id, revision);
      assert.deepEqual(f.db.get("documents", row.id), row);
      assert.deepEqual(readdirSync(f.folder), []);
    }
  } finally {
    f.close();
  }
});

test("selected agent pages cannot return a stale linked passage", async () => {
  const { createLocalAgentTools } = await import("../src/lib/local/agent");
  const { requestedTools } = await import("../src/lib/local/chat-router");
  const f = fixture();
  try {
    const file = join(f.folder, "notes.txt");
    writeFileSync(file, "first");
    connectFolder(f.db, f.assistant.id, f.folder, false);
    const doc = f.db.rows("documents")[0];
    await ready(f.db, doc.id);
    const select = () => createLocalAgentTools({
      db: f.db, assistantId: f.assistant.id, signal: new AbortController().signal,
      trace: { projectId: f.project.id, traceId: randomUUID(), sessionId: randomUUID() },
      request: requestedTools("Read my documents"), embeddingProfile: null, emit() {}, async saveArtifacts() {},
    }).tools[1];
    const args = { document_id: "doc_1", start_chunk: 0 };
    assert.match(await select().invoke(args), /Indexed knowledge/);
    const page = select();
    writeFileSync(file, "replaced");
    await assert.rejects(page.invoke(args));
  } finally {
    f.close();
  }
});
