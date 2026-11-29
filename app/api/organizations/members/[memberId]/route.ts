import { auth } from "@/lib/auth";
import { ApiError } from "@/lib/platform/api-error";
import { apiData, readJson, withOrg } from "@/lib/platform/api";
import { capabilities } from "@/lib/capabilities";

export async function PATCH(
  request: Request,
  context: RouteContext<"/api/organizations/members/[memberId]">,
) {
  return withOrg(request, "manage", async (actor) => {
    const input = await readJson<{ role?: string }>(request);
    if (input.role !== "admin" && input.role !== "member") {
      throw new ApiError(400, "invalid_role", "Only admin and member roles can be assigned here.");
    }
    const { memberId } = await context.params;
    const current = await auth.api.listMembers({
      headers: request.headers,
      query: { organizationId: actor.organizationId },
    });
    const target = current.members.find((member) => member.id === memberId);
    if (!target) throw new ApiError(404, "member_not_found", "Member not found.");
    if (!capabilities(actor.role).isOwner && capabilities(target.role).isOwner) {
      throw new ApiError(403, "forbidden", "Admins cannot change the owner role.");
    }

    const updated = await auth.api.updateMemberRole({
      headers: request.headers,
      body: { memberId, organizationId: actor.organizationId, role: input.role },
    });
    return apiData(updated);
  });
}

export async function DELETE(
  request: Request,
  context: RouteContext<"/api/organizations/members/[memberId]">,
) {
  return withOrg(request, "owner", async (actor) => {
    const { memberId } = await context.params;
    const current = await auth.api.listMembers({
      headers: request.headers,
      query: { organizationId: actor.organizationId },
    });
    const target = current.members.find((member) => member.id === memberId);
    if (!target) throw new ApiError(404, "member_not_found", "Member not found.");

    const removed = await auth.api.removeMember({
      headers: request.headers,
      body: { memberIdOrEmail: target.id, organizationId: actor.organizationId },
    });
    return apiData(removed);
  });
}
