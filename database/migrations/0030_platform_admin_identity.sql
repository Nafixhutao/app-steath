-- Platform Admin is a distinct identity, not a tenant: the sign-up seam records
-- the decision on the User row, and the personal-Organization trigger skips it.
-- The column defaults to false, so existing Users keep their Organization.
ALTER TABLE "user" ADD COLUMN "platformAdmin" boolean NOT NULL DEFAULT false;

-- Keep the personal Organization atomic for tenant Users. A Platform Admin is
-- checked here as well, so no code path can create a stray tenant by inserting
-- a User directly.
CREATE OR REPLACE FUNCTION platform_create_personal_organization()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  base_slug text;
  organization_id text;
BEGIN
  IF NEW."platformAdmin" THEN
    RETURN NEW;
  END IF;

  base_slug := lower(coalesce(nullif(NEW."username", ''), split_part(NEW."email", '@', 1)));
  base_slug := regexp_replace(base_slug, '[^a-z0-9]+', '-', 'g');
  base_slug := btrim(base_slug, '-');

  IF base_slug = '' THEN
    base_slug := 'workspace';
  END IF;

  organization_id := gen_random_uuid()::text;

  INSERT INTO "organization" ("id", "name", "slug", "createdAt")
  VALUES (
    organization_id,
    NEW."name" || ' Organization',
    base_slug || '-' || substr(md5(random()::text || clock_timestamp()::text), 1, 8),
    now()
  );

  INSERT INTO "member" ("id", "organizationId", "userId", "role", "createdAt")
  VALUES (gen_random_uuid()::text, organization_id, NEW."id", 'owner', now());

  RETURN NEW;
END;
$$;
