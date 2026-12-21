import { peerController } from "@/lib/local/peer/controller";
import { jsonBody } from "@/lib/http";
import { requireDesktop } from "@/lib/local/application";
import { Security } from "@/lib/local/inbound/security";
import { dataDirectory, localDatabase } from "@/lib/local/database";
import { desktopController } from "@/lib/local/inbound/runtime";

export const runtime = "nodejs";
const host = globalThis as typeof globalThis & {
  siaasPeer?: ReturnType<typeof peerController>;
  siaasMcp?: ReturnType<typeof desktopController>;
};
export async function POST(req: Request) {
  try {
    requireDesktop(req);
    const input = await jsonBody(req, 32768);
    if (typeof input?.action === "string" && input.action.startsWith("peer")) {
      const peer = (host.siaasPeer ??= peerController(localDatabase()));
      return Response.json(await peer(req, input), {
        headers: { "Cache-Control": "no-store" },
      });
    }
    // Emergency revocation must also work while the headless process owns
    // the primary database. This path can only remove an existing grant.
    if (!host.siaasMcp && input?.action === "revoke") {
      const store = new Security(dataDirectory(), false);
      try {
        return Response.json(store.administer(req, input));
      } finally {
        store.close();
      }
    }
    const service = (host.siaasMcp ??= desktopController(localDatabase()));
    return Response.json(await service.desktop(req, input), {
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return Response.json({ error: "unavailable" }, { status: 403 });
  }
}
