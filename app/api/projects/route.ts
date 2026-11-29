import { ApiError } from "@/lib/platform/api-error";
import { apiData, apiError, withOrg } from "@/lib/platform/api";
import { createProject, listProjects } from "@/lib/platform/projects";

export async function GET(request: Request) {
  return withOrg(request, "use", async (actor) => {
    return apiData(await listProjects(actor.organizationId));
  });
}

export async function POST(request: Request) {
  let input: { name?: unknown; slug?: unknown };
  try {
    input = (await request.json()) as { name?: unknown; slug?: unknown };
  } catch {
    return apiError(new ApiError(400, "invalid_body", "Invalid request body."));
  }

  return withOrg(request, "manage", async (actor) => {
    const project = await createProject({
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      name: input.name,
      slug: input.slug,
    });

    return apiData(project, 201);
  });
}
