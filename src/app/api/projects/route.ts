import { desktopApplication } from "@/lib/local/application";
import { after } from "next/server";
import { localWorkspace, fail, jsonBody } from "@/lib/http";
export async function POST(req: Request) {
  try {
    const { db } = await localWorkspace(req);
    const result = await desktopApplication(db, req).createProject(
      await jsonBody(req),
    );
    if (result.documents.length) {
      const { processTemplateSources } =
        await import("@/lib/local/web-ingestion");
      after(() => processTemplateSources(db, result.documents));
    }
    return Response.json(result.project, { status: 201 });
  } catch (error) {
    return fail(error);
  }
}
