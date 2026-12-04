// Input is a stable private copy of the stopped profile's DB and WAL.
import {DatabaseSync} from "node:sqlite";
const db=new DatabaseSync(process.argv[2],{readOnly:true});
try {
 db.exec("PRAGMA query_only=ON");
 const integrity=db.prepare("PRAGMA quick_check").get().quick_check;
 if(integrity!=="ok") throw Error("Incomplete SQLite snapshot");
 const events=db.prepare(`SELECT project_id,assistant_id,trace_id,sequence,kind,created_at,
   json_extract(details,'$.reason_code') AS reason_code FROM execution_events
   WHERE json_extract(details,'$.tool_key')='media.image.generate' ORDER BY session_id,sequence`).all();
 const artifacts=db.prepare("SELECT id,project_id,assistant_id,digest,length(bytes) AS size FROM media_files ORDER BY id").all();
 console.log(JSON.stringify({integrity,events,artifacts,baseline:"unavailable in original harness",originalAttempt:"INCOMPLETE"},null,2));
} finally {db.close()}
