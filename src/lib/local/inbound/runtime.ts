import { revisions } from "./capabilities";
import { z } from "zod";
import { LocalDatabase } from "../database";
import { claimProfile } from "../profile-owner";
import { requireDesktop } from "../application";
import { Security } from "./security";
import { listen } from "./http";

function controller(db: LocalDatabase, policy: Security) {
  let stop: (() => Promise<void>) | undefined;
  let tail = Promise.resolve();
  let closed = false;
  let shutdownPending = false;
  function serial<T>(run: () => Promise<T>) {
    const next = tail.then(run);
    tail = next.then(
      () => {},
      () => {},
    );
    return next;
  }
  const status = () => ({
    version: 1,
    running: !!stop && !shutdownPending,
    endpoint: stop && !shutdownPending ? policy.resource : null,
    ...(shutdownPending ? { shutdownPending: true } : {}),
  });
  const halt = async () => {
    if (!stop) return;
    // Keep the handle if drain fails. Only an explicit stop or close can
    // complete recovery. Never advertise or replace the fenced listener.
    shutdownPending = true;
    await stop();
    stop = undefined;
    shutdownPending = false;
  };
  const change = (action: "start" | "stop" | "restart") =>
    serial(async () => {
      if (closed) throw Error();
      if (shutdownPending && action !== "stop") throw Error("Shutdown pending");
      if (action !== "start") await halt();
      if (action !== "stop" && !stop) stop = await listen(db, policy);
      return status();
    });
  return {
    change,
    status,
    async desktop(req: Request, input: unknown) {
      requireDesktop(req);
      if (req.method !== "POST") throw Error();
      const lifecycle = z
        .strictObject({ action: z.enum(["start", "stop", "restart"]) })
        .safeParse(input);
      if (lifecycle.success) return change(lifecycle.data.action);
      return serial(async () => {
        if (closed) throw Error();
        const action = (input as { action?: string } | null)?.action;
        if (shutdownPending && action !== "status" && action !== "revoke")
          throw Error("Shutdown pending");
        // Use the committed response, without another SQLite read between
        // the transaction and the synchronous listener fence.
        const result = policy.administer(req, input, db);
        if (
          action === "configure" &&
          "settings" in result &&
          !result.settings.enabled
        )
          await halt();
        return { ...status(), revisions, ...result };
      });
    },
    close: () =>
      serial(async () => {
        if (!closed) {
          await halt();
          policy.close();
          closed = true;
        }
      }),
  };
}
export function desktopController(db: LocalDatabase) {
  return controller(db, new Security(db.directory, true));
}
// The installed entry point supplies only a verified directory. Never initialize
// or upgrade a profile from a headless start. Only desktop can provision it.
export async function headless(directory: string) {
  const release = claimProfile(directory);
  let db: LocalDatabase | undefined, policy: Security | undefined;
  try {
    const check = new LocalDatabase(directory, "inspect");
    try {
      if (check.sql.prepare("PRAGMA user_version").get()?.user_version !== 16)
        throw Error("Incompatible profile");
    } finally {
      check.close();
    }
    policy = new Security(directory, false);
    if (!policy.config().enabled) throw Error("Disabled");
    db = new LocalDatabase(directory);
    const own = controller(db, policy);
    await own.change("start");
    let closing: Promise<void> | undefined;
    return {
      status: own.status,
      restart: () => own.change("restart"),
      close: () =>
        (closing ??= own
          .close()
          .then(() => {
            db!.close();
            release();
          })
          .catch((error) => {
            closing = undefined;
            throw error;
          })),
    };
  } catch (e) {
    policy?.close();
    db?.close();
    release();
    throw e;
  }
}
