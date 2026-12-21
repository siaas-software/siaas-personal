import { desktopApplication } from "@/lib/local/application";
import { localWorkspace, fail, jsonBody, uuid } from "@/lib/http";
import { desktopAssistantSchema } from "@/lib/validation";
export async function POST(req: Request) {
  try {
    const { db } = await localWorkspace(req);
    const body = await jsonBody(req);
    const project = uuid.parse(body?.project_id);
    const fields = desktopAssistantSchema.parse(body);
    return Response.json(
      await desktopApplication(db, req).createAssistant({ project, fields }),
      { status: 201 },
    );
  } catch (error) {
    return fail(error);
  }
}
