import { ApiError } from "@/lib/platform/api-error";
import { apiData, readJson, withOrg } from "@/lib/platform/api";
import { deleteOrganizationWithConfirmation } from "@/lib/platform/organization-management";

type DeleteOrganizationInput = {
  organizationId?: string;
  confirmation?: string;
};

export async function POST(request: Request) {
  return withOrg(request, "owner", async (actor) => {
    const input = await readJson<DeleteOrganizationInput>(request);
    if (input.organizationId && input.organizationId !== actor.organizationId) {
      throw new ApiError(403, "forbidden", "Only the active Organization can be deleted here.");
    }
    if (typeof input.confirmation !== "string" || !input.confirmation.trim()) {
      throw new ApiError(
        400,
        "invalid_confirmation",
        "Organization name confirmation is required.",
      );
    }
    const deleted = await deleteOrganizationWithConfirmation({
      organizationId: actor.organizationId,
      actorUserId: actor.userId,
      name: input.confirmation.trim(),
    });
    if (!deleted) {
      throw new ApiError(403, "forbidden", "Organization name mismatch or owner access required.");
    }
    return apiData({ deleted: true });
  });
}
