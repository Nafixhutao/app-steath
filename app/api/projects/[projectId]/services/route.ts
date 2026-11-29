import { ApiError } from "@/lib/platform/api-error";
import { apiData, apiError, withOrg } from "@/lib/platform/api";
import { createService, listServices } from "@/lib/platform/services";

export async function GET(
  request: Request,
  context: RouteContext<"/api/projects/[projectId]/services">,
) {
  return withOrg(request, "use", async (actor) => {
    const { projectId } = await context.params;
    return apiData(await listServices(actor.organizationId, projectId));
  });
}

export async function POST(
  request: Request,
  context: RouteContext<"/api/projects/[projectId]/services">,
) {
  let input: {
    name?: unknown;
    repoUrl?: unknown;
    branch?: unknown;
    dockerfilePath?: unknown;
    containerPort?: unknown;
    healthPath?: unknown;
  };
  try {
    input = (await request.json()) as typeof input;
  } catch {
    return apiError(new ApiError(400, "invalid_body", "Invalid request body."));
  }

  return withOrg(request, "manage", async (actor) => {
    const { projectId } = await context.params;
    const service = await createService({
      organizationId: actor.organizationId,
      projectId,
      actorUserId: actor.userId,
      name: input.name,
      repoUrl: input.repoUrl,
      branch: input.branch,
      dockerfilePath: input.dockerfilePath,
      containerPort: input.containerPort,
      healthPath: input.healthPath,
    });

    return apiData(service, 201);
  });
}
