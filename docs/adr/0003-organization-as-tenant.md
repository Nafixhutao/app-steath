# Organization as the tenant from the start

Every hosting resource is owned by an Organization, not directly by a User. We chose the organization model from the MVP even though it adds complexity (membership, roles, invitations), because migrating from individual accounts to multi-tenancy after data exists is far more expensive. The Better Auth organization plugin is used for membership and roles.
