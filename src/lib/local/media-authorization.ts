import type { DatabaseSync } from "node:sqlite";
import type { LocalDatabase } from "./database";

// Persistent, scoped epochs also observe another SQLite connection and prevent
// deny/allow or membership removal/restoration between observer ticks.
export function installMediaAuthorization(sql: DatabaseSync) {
  sql.exec(
    "CREATE TABLE IF NOT EXISTS media_authorization_revisions (scope TEXT PRIMARY KEY, revision INTEGER NOT NULL)",
  );
  const bump = (key: string) =>
    `INSERT INTO media_authorization_revisions VALUES (${key},1) ON CONFLICT(scope) DO UPDATE SET revision=revision+1;`;
  for (const capability of ["media.image.generate", "media.process"]) {
    const decision = (row: string) =>
      `(SELECT json_extract(value,'$.decision') FROM json_each(${row}.body,'$.permissions.rules') WHERE json_extract(value,'$.capability')='${capability}' LIMIT 1)`;
    const suffix = capability.replaceAll(".", "_");
    const key = (row: string) => `'${capability}:project:' || ${row}.id`;
    sql.exec(`CREATE TRIGGER IF NOT EXISTS media_project_${suffix}_update AFTER UPDATE ON projects
      WHEN OLD.tenant_id IS NOT NEW.tenant_id OR ${decision("OLD")} IS NOT ${decision("NEW")}
      BEGIN ${bump(key("OLD"))} END;
      CREATE TRIGGER IF NOT EXISTS media_project_${suffix}_delete AFTER DELETE ON projects BEGIN ${bump(key("OLD"))} END;`);
    const fields = [
      "enabled",
      "threads",
      ...(capability === "media.image.generate" ? ["generation"] : []),
    ];
    const changed = fields
      .map(
        (f) =>
          `json_extract(OLD.body,'$.media_settings.${f}') IS NOT json_extract(NEW.body,'$.media_settings.${f}')`,
      )
      .join(" OR ");
    sql.exec(`CREATE TRIGGER IF NOT EXISTS media_workspace_${suffix}_update AFTER UPDATE ON workspaces WHEN ${changed}
      BEGIN ${bump(`'${capability}:workspace:' || OLD.id`)} END;`);
  }
  sql.exec(`CREATE TRIGGER IF NOT EXISTS media_assistant_update AFTER UPDATE ON assistants
    WHEN OLD.project_id IS NOT NEW.project_id OR OLD.tenant_id IS NOT NEW.tenant_id
    BEGIN ${bump("'assistant:' || OLD.id")} END;
    CREATE TRIGGER IF NOT EXISTS media_assistant_delete AFTER DELETE ON assistants
    BEGIN ${bump("'assistant:' || OLD.id")} END;`);
}
export function mediaAuthorizationEpoch(
  db: LocalDatabase,
  capability: string,
  project: string,
  assistant: string,
  tenant: string,
) {
  const get = db.sql.prepare(
    "SELECT revision FROM media_authorization_revisions WHERE scope=?",
  );
  return [
    `${capability}:project:${project}`,
    `assistant:${assistant}`,
    `${capability}:workspace:${tenant}`,
  ]
    .map((key) => get.get(key)?.revision ?? 0)
    .join(":");
}
