import { ApiError } from "@/lib/platform/api-error";
import { apiData, apiError, withOrg } from "@/lib/platform/api";
import { deleteProject, getProject, updateProject } from "@/lib/platform/projects";

export async function GET(request: Request, context: RouteContext<"/api/projects/[projectId]">) {
  return withOrg(request, "use", async (actor) => {
    const { projectId } = await context.params;
    return apiData(await getProject(actor.organizationId, projectId));
  });
}

export async function PATCH(request: Request, context: RouteContext<"/api/projects/[projectId]">) {
  let input: { name?: unknown; slug?: unknown };
  try {
    input = (await request.json()) as { name?: unknown; slug?: unknown };
  } catch {
    return apiError(new ApiError(400, "invalid_body", "Invalid request body."));
  }

  return withOrg(request, "manage", async (actor) => {
    const { projectId } = await context.params;
    const project = await updateProject({
      organizationId: actor.organizationId,
      projectId,
      actorUserId: actor.userId,
      name: input.name,
      slug: input.slug,
    });

    return apiData(project);
  });
}

export async function DELETE(request: Request, context: RouteContext<"/api/projects/[projectId]">) {
  let input: { confirmation?: unknown };
  try {
    input = (await request.json()) as { confirmation?: unknown };
  } catch {
    return apiError(new ApiError(400, "invalid_body", "Invalid request body."));
  }

  return withOrg(request, "manage", async (actor) => {
    const { projectId } = await context.params;
    const deleted = await deleteProject({
      organizationId: actor.organizationId,
      projectId,
      actorUserId: actor.userId,
      confirmation: input.confirmation,
    });

    return apiData({ id: deleted.id });
  });
}
