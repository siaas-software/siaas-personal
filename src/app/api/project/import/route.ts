import { desktopApplication } from "@/lib/local/application";
import { after } from "next/server";
import { localWorkspace, fail, jsonBody, uuid } from "@/lib/http";
export async function POST(req: Request) {
  try {
    const { db } = await localWorkspace(req);
    const project = uuid.parse(new URL(req.url).searchParams.get("project"));
    const result = await desktopApplication(db, req).importProject({
      project,
      bundle: await jsonBody(req, 512000),
    });
    if (result.documents.length) {
      const { processTemplateSources } =
        await import("@/lib/local/web-ingestion");
      after(() => processTemplateSources(db, result.documents));
    }
    return Response.json(
      {
        name: result.project.name,
        assistants: result.assistantIds.length,
        sources: result.documents.length,
      },
      { status: 201 },
    );
  } catch (error) {
    return fail(error);
  }
}
