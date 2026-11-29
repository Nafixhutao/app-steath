import { apiData, readJson, withOrg } from "@/lib/platform/api";
import { deleteProjectStorageBucket } from "@/lib/platform/storage";

/**
 * Deletes a Bucket and everything in it. The caller must type the Bucket name,
 * because the Node Agent removes the objects before the row is deleted.
 */
export async function DELETE(
  request: Request,
  context: RouteContext<"/api/projects/[projectId]/storage/[bucketId]">,
) {
  return withOrg(request, "manage", async (actor) => {
    const input = await readJson<{ confirmation?: unknown }>(request);
    const { projectId, bucketId } = await context.params;
    const deleted = await deleteProjectStorageBucket({
      organizationId: actor.organizationId,
      projectId,
      bucketId,
      actorUserId: actor.userId,
      confirmation: input.confirmation,
    });

    return apiData({ id: deleted.id });
  });
}
