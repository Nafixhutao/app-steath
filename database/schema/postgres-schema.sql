--
-- PostgreSQL database dump
--

\restrict DVtgaauj63egOWlay1ZXMhp40cHlgkC3vD5fs1gRveyp0icPYyeKHTgZ7eis3Vl

-- Dumped from database version 16.16
-- Dumped by pg_dump version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: pgcrypto; Type: EXTENSION; Schema: -; Owner: -
--

CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public;


--
-- Name: EXTENSION pgcrypto; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON EXTENSION pgcrypto IS 'cryptographic functions';


--
-- Name: platform_create_personal_organization(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.platform_create_personal_organization() RETURNS trigger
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


--
-- Name: platform_prevent_last_owner_removal(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.platform_prevent_last_owner_removal() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
DECLARE
  owner_count integer;
BEGIN
  IF current_setting('platform.allow_owner_removal', true) = 'true' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF 'owner' = ANY(string_to_array(OLD."role", ',')) AND (
    TG_OP = 'DELETE' OR NOT ('owner' = ANY(string_to_array(NEW."role", ',')))
  ) THEN
    PERFORM pg_advisory_xact_lock(hashtext(OLD."organizationId"));
    SELECT count(*) INTO owner_count
    FROM "member"
    WHERE "organizationId" = OLD."organizationId"
      AND 'owner' = ANY(string_to_array("role", ','));

    IF owner_count <= 1 THEN
      RAISE EXCEPTION 'The last Organization owner cannot be removed or demoted'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;


--
-- Name: platform_set_active_organization(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.platform_set_active_organization() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW."activeOrganizationId" IS NULL THEN
    SELECT "organizationId"
    INTO NEW."activeOrganizationId"
    FROM "member"
    WHERE "userId" = NEW."userId"
    ORDER BY "createdAt" ASC
    LIMIT 1;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: platform_touch_backup_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.platform_touch_backup_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW."updatedAt" := now();
  RETURN NEW;
END;
$$;


--
-- Name: platform_touch_custom_domain_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.platform_touch_custom_domain_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW."updatedAt" := now();
  RETURN NEW;
END;
$$;


--
-- Name: platform_touch_database_proxy_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.platform_touch_database_proxy_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW."updatedAt" := now();
  RETURN NEW;
END;
$$;


--
-- Name: platform_touch_database_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.platform_touch_database_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW."updatedAt" := now();
  RETURN NEW;
END;
$$;


--
-- Name: platform_touch_email_outbox_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.platform_touch_email_outbox_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW."updatedAt" := now();
  RETURN NEW;
END;
$$;


--
-- Name: platform_touch_email_provider_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.platform_touch_email_provider_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW."updatedAt" := now();
  RETURN NEW;
END;
$$;


--
-- Name: platform_touch_environment_variable_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.platform_touch_environment_variable_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW."updatedAt" := now();
  RETURN NEW;
END;
$$;


--
-- Name: platform_touch_job_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.platform_touch_job_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW."updatedAt" := now();
  RETURN NEW;
END;
$$;


--
-- Name: platform_touch_project_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.platform_touch_project_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW."updatedAt" := now();
  RETURN NEW;
END;
$$;


--
-- Name: platform_touch_restore_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.platform_touch_restore_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW."updatedAt" := now();
  RETURN NEW;
END;
$$;


--
-- Name: platform_touch_service_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.platform_touch_service_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW."updatedAt" := now();
  RETURN NEW;
END;
$$;


--
-- Name: platform_touch_storage_bucket_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.platform_touch_storage_bucket_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW."updatedAt" := now();
  RETURN NEW;
END;
$$;


--
-- Name: platform_touch_volume_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.platform_touch_volume_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  NEW."updatedAt" := now();
  RETURN NEW;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: abuse_report; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.abuse_report (
    id text NOT NULL,
    "targetUrl" text NOT NULL,
    category text NOT NULL,
    description text NOT NULL,
    "reporterEmail" text,
    status text DEFAULT 'new'::text NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT abuse_report_category_values CHECK ((category = ANY (ARRAY['malware'::text, 'phishing'::text, 'spam'::text, 'copyright'::text, 'other'::text]))),
    CONSTRAINT abuse_report_status_values CHECK ((status = ANY (ARRAY['new'::text, 'triaged'::text, 'resolved'::text, 'dismissed'::text])))
);
ALTER TABLE ONLY public.abuse_report ALTER COLUMN id SET (pg_attver=27819176);
ALTER TABLE ONLY public.abuse_report ALTER COLUMN "targetUrl" SET (pg_attver=27819176);
ALTER TABLE ONLY public.abuse_report ALTER COLUMN category SET (pg_attver=27819176);
ALTER TABLE ONLY public.abuse_report ALTER COLUMN description SET (pg_attver=27819176);
ALTER TABLE ONLY public.abuse_report ALTER COLUMN "reporterEmail" SET (pg_attver=27819176);
ALTER TABLE ONLY public.abuse_report ALTER COLUMN status SET (pg_attver=27819176);
ALTER TABLE ONLY public.abuse_report ALTER COLUMN "createdAt" SET (pg_attver=27819176);
ALTER TABLE ONLY public.abuse_report ALTER COLUMN "updatedAt" SET (pg_attver=27819176);


--
-- Name: abuse_report_rate_limit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.abuse_report_rate_limit (
    "ipHash" text NOT NULL,
    "windowStartedAt" timestamp with time zone NOT NULL,
    count integer NOT NULL
);
ALTER TABLE ONLY public.abuse_report_rate_limit ALTER COLUMN "ipHash" SET (pg_attver=27850608);
ALTER TABLE ONLY public.abuse_report_rate_limit ALTER COLUMN "windowStartedAt" SET (pg_attver=27850608);
ALTER TABLE ONLY public.abuse_report_rate_limit ALTER COLUMN count SET (pg_attver=27850608);


--
-- Name: account; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.account (
    id text DEFAULT gen_random_uuid() NOT NULL,
    "accountId" text NOT NULL,
    "providerId" text NOT NULL,
    "userId" text NOT NULL,
    "accessToken" text,
    "refreshToken" text,
    "idToken" text,
    "accessTokenExpiresAt" timestamp with time zone,
    "refreshTokenExpiresAt" timestamp with time zone,
    scope text,
    password text,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL
);
ALTER TABLE ONLY public.account ALTER COLUMN id SET (pg_attver=27011936);
ALTER TABLE ONLY public.account ALTER COLUMN "accountId" SET (pg_attver=27011936);
ALTER TABLE ONLY public.account ALTER COLUMN "providerId" SET (pg_attver=27011936);
ALTER TABLE ONLY public.account ALTER COLUMN "userId" SET (pg_attver=27011936);
ALTER TABLE ONLY public.account ALTER COLUMN "accessToken" SET (pg_attver=27011936);
ALTER TABLE ONLY public.account ALTER COLUMN "refreshToken" SET (pg_attver=27011936);
ALTER TABLE ONLY public.account ALTER COLUMN "idToken" SET (pg_attver=27011936);
ALTER TABLE ONLY public.account ALTER COLUMN "accessTokenExpiresAt" SET (pg_attver=27011936);
ALTER TABLE ONLY public.account ALTER COLUMN "refreshTokenExpiresAt" SET (pg_attver=27011936);
ALTER TABLE ONLY public.account ALTER COLUMN scope SET (pg_attver=27011936);
ALTER TABLE ONLY public.account ALTER COLUMN password SET (pg_attver=27011936);
ALTER TABLE ONLY public.account ALTER COLUMN "createdAt" SET (pg_attver=27011936);
ALTER TABLE ONLY public.account ALTER COLUMN "updatedAt" SET (pg_attver=27011936);


--
-- Name: admin_assistant_conversation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_assistant_conversation (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "adminUserId" text NOT NULL,
    title text DEFAULT 'New conversation'::text NOT NULL,
    model text,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "archivedAt" timestamp with time zone
);
ALTER TABLE ONLY public.admin_assistant_conversation ALTER COLUMN id SET (pg_attver=5482447648);
ALTER TABLE ONLY public.admin_assistant_conversation ALTER COLUMN "adminUserId" SET (pg_attver=5482447648);
ALTER TABLE ONLY public.admin_assistant_conversation ALTER COLUMN title SET (pg_attver=5482447648);
ALTER TABLE ONLY public.admin_assistant_conversation ALTER COLUMN model SET (pg_attver=5482447648);
ALTER TABLE ONLY public.admin_assistant_conversation ALTER COLUMN "createdAt" SET (pg_attver=5482447648);
ALTER TABLE ONLY public.admin_assistant_conversation ALTER COLUMN "updatedAt" SET (pg_attver=5482447648);
ALTER TABLE ONLY public.admin_assistant_conversation ALTER COLUMN "archivedAt" SET (pg_attver=5482447648);


--
-- Name: admin_assistant_message; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_assistant_message (
    id text NOT NULL,
    "conversationId" text NOT NULL,
    role text NOT NULL,
    parts jsonb NOT NULL,
    metadata jsonb,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.admin_assistant_message ALTER COLUMN id SET (pg_attver=5482551448);
ALTER TABLE ONLY public.admin_assistant_message ALTER COLUMN "conversationId" SET (pg_attver=5482551448);
ALTER TABLE ONLY public.admin_assistant_message ALTER COLUMN role SET (pg_attver=5482551448);
ALTER TABLE ONLY public.admin_assistant_message ALTER COLUMN parts SET (pg_attver=5482551448);
ALTER TABLE ONLY public.admin_assistant_message ALTER COLUMN metadata SET (pg_attver=5482551448);
ALTER TABLE ONLY public.admin_assistant_message ALTER COLUMN "createdAt" SET (pg_attver=5482551448);


--
-- Name: admin_assistant_model_speed; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_assistant_model_speed (
    model text NOT NULL,
    tokens bigint DEFAULT 0 NOT NULL,
    "decodeMs" bigint DEFAULT 0 NOT NULL,
    samples integer DEFAULT 0 NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.admin_assistant_model_speed ALTER COLUMN model SET (pg_attver=6387128720);
ALTER TABLE ONLY public.admin_assistant_model_speed ALTER COLUMN tokens SET (pg_attver=6387128720);
ALTER TABLE ONLY public.admin_assistant_model_speed ALTER COLUMN "decodeMs" SET (pg_attver=6387128720);
ALTER TABLE ONLY public.admin_assistant_model_speed ALTER COLUMN samples SET (pg_attver=6387128720);
ALTER TABLE ONLY public.admin_assistant_model_speed ALTER COLUMN "updatedAt" SET (pg_attver=6387128720);


--
-- Name: admin_assistant_usage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_assistant_usage (
    "adminUserId" text NOT NULL,
    day date NOT NULL,
    requests integer DEFAULT 0 NOT NULL,
    "promptTokens" bigint DEFAULT 0 NOT NULL,
    "completionTokens" bigint DEFAULT 0 NOT NULL
);
ALTER TABLE ONLY public.admin_assistant_usage ALTER COLUMN "adminUserId" SET (pg_attver=5482589856);
ALTER TABLE ONLY public.admin_assistant_usage ALTER COLUMN day SET (pg_attver=5482589856);
ALTER TABLE ONLY public.admin_assistant_usage ALTER COLUMN requests SET (pg_attver=5482589856);
ALTER TABLE ONLY public.admin_assistant_usage ALTER COLUMN "promptTokens" SET (pg_attver=5482589856);
ALTER TABLE ONLY public.admin_assistant_usage ALTER COLUMN "completionTokens" SET (pg_attver=5482589856);


--
-- Name: admin_db_metric; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_db_metric (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    connections integer NOT NULL,
    "maxConnections" integer NOT NULL,
    "activeQueries" integer NOT NULL,
    "cacheHitRatioKnown" boolean NOT NULL,
    "cacheHitRatioPercent" numeric(5,2) NOT NULL,
    "transactionsPerSec" numeric(10,2) NOT NULL,
    "queryLatencyMs" numeric(10,2) NOT NULL,
    "replicationStandbys" integer DEFAULT 0 NOT NULL,
    "databaseSizeBytes" bigint NOT NULL,
    "uptimeSeconds" numeric(12,2) NOT NULL,
    "capturedAt" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.admin_db_metric ALTER COLUMN id SET (pg_attver=27901144);
ALTER TABLE ONLY public.admin_db_metric ALTER COLUMN connections SET (pg_attver=27901144);
ALTER TABLE ONLY public.admin_db_metric ALTER COLUMN "maxConnections" SET (pg_attver=27901144);
ALTER TABLE ONLY public.admin_db_metric ALTER COLUMN "activeQueries" SET (pg_attver=27901144);
ALTER TABLE ONLY public.admin_db_metric ALTER COLUMN "cacheHitRatioKnown" SET (pg_attver=27901144);
ALTER TABLE ONLY public.admin_db_metric ALTER COLUMN "cacheHitRatioPercent" SET (pg_attver=27901144);
ALTER TABLE ONLY public.admin_db_metric ALTER COLUMN "transactionsPerSec" SET (pg_attver=27901144);
ALTER TABLE ONLY public.admin_db_metric ALTER COLUMN "queryLatencyMs" SET (pg_attver=27901144);
ALTER TABLE ONLY public.admin_db_metric ALTER COLUMN "replicationStandbys" SET (pg_attver=27901144);
ALTER TABLE ONLY public.admin_db_metric ALTER COLUMN "databaseSizeBytes" SET (pg_attver=27901144);
ALTER TABLE ONLY public.admin_db_metric ALTER COLUMN "uptimeSeconds" SET (pg_attver=27901144);
ALTER TABLE ONLY public.admin_db_metric ALTER COLUMN "capturedAt" SET (pg_attver=27901144);


--
-- Name: admin_incident; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_incident (
    id text NOT NULL,
    title text NOT NULL,
    severity text NOT NULL,
    status text NOT NULL,
    services jsonb DEFAULT '[]'::jsonb NOT NULL,
    "startedAt" timestamp with time zone NOT NULL,
    "resolvedAt" timestamp with time zone,
    "createdByAccountId" text,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT admin_incident_severity_check CHECK ((severity = ANY (ARRAY['info'::text, 'warning'::text, 'critical'::text]))),
    CONSTRAINT admin_incident_status_check CHECK ((status = ANY (ARRAY['investigating'::text, 'identified'::text, 'monitoring'::text, 'resolved'::text])))
);
ALTER TABLE ONLY public.admin_incident ALTER COLUMN id SET (pg_attver=27941136);
ALTER TABLE ONLY public.admin_incident ALTER COLUMN title SET (pg_attver=27941136);
ALTER TABLE ONLY public.admin_incident ALTER COLUMN severity SET (pg_attver=27941136);
ALTER TABLE ONLY public.admin_incident ALTER COLUMN status SET (pg_attver=27941136);
ALTER TABLE ONLY public.admin_incident ALTER COLUMN services SET (pg_attver=27941136);
ALTER TABLE ONLY public.admin_incident ALTER COLUMN "startedAt" SET (pg_attver=27941136);
ALTER TABLE ONLY public.admin_incident ALTER COLUMN "resolvedAt" SET (pg_attver=27941136);
ALTER TABLE ONLY public.admin_incident ALTER COLUMN "createdByAccountId" SET (pg_attver=27941136);
ALTER TABLE ONLY public.admin_incident ALTER COLUMN "createdAt" SET (pg_attver=27941136);
ALTER TABLE ONLY public.admin_incident ALTER COLUMN "updatedAt" SET (pg_attver=27941136);


--
-- Name: admin_incident_event; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_incident_event (
    id text NOT NULL,
    "incidentId" text NOT NULL,
    kind text NOT NULL,
    message text NOT NULL,
    "actorAccountId" text,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT admin_incident_event_kind_check CHECK ((kind = ANY (ARRAY['alert'::text, 'deployment'::text, 'restart'::text, 'backup'::text, 'configuration'::text, 'monitor'::text, 'note'::text])))
);
ALTER TABLE ONLY public.admin_incident_event ALTER COLUMN id SET (pg_attver=27964640);
ALTER TABLE ONLY public.admin_incident_event ALTER COLUMN "incidentId" SET (pg_attver=27964640);
ALTER TABLE ONLY public.admin_incident_event ALTER COLUMN kind SET (pg_attver=27964640);
ALTER TABLE ONLY public.admin_incident_event ALTER COLUMN message SET (pg_attver=27964640);
ALTER TABLE ONLY public.admin_incident_event ALTER COLUMN "actorAccountId" SET (pg_attver=27964640);
ALTER TABLE ONLY public.admin_incident_event ALTER COLUMN "createdAt" SET (pg_attver=27964640);


--
-- Name: admin_redis_metric; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_redis_metric (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    connections integer NOT NULL,
    "maxClients" integer NOT NULL,
    "opsPerSec" numeric(12,2) NOT NULL,
    "hitRateKnown" boolean NOT NULL,
    "hitRatePercent" numeric(5,2) NOT NULL,
    "memoryUsedBytes" bigint NOT NULL,
    "memoryMaxBytes" bigint NOT NULL,
    keys bigint NOT NULL,
    "uptimeSeconds" numeric(12,2) NOT NULL,
    "capturedAt" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.admin_redis_metric ALTER COLUMN id SET (pg_attver=27920768);
ALTER TABLE ONLY public.admin_redis_metric ALTER COLUMN connections SET (pg_attver=27920768);
ALTER TABLE ONLY public.admin_redis_metric ALTER COLUMN "maxClients" SET (pg_attver=27920768);
ALTER TABLE ONLY public.admin_redis_metric ALTER COLUMN "opsPerSec" SET (pg_attver=27920768);
ALTER TABLE ONLY public.admin_redis_metric ALTER COLUMN "hitRateKnown" SET (pg_attver=27920768);
ALTER TABLE ONLY public.admin_redis_metric ALTER COLUMN "hitRatePercent" SET (pg_attver=27920768);
ALTER TABLE ONLY public.admin_redis_metric ALTER COLUMN "memoryUsedBytes" SET (pg_attver=27920768);
ALTER TABLE ONLY public.admin_redis_metric ALTER COLUMN "memoryMaxBytes" SET (pg_attver=27920768);
ALTER TABLE ONLY public.admin_redis_metric ALTER COLUMN keys SET (pg_attver=27920768);
ALTER TABLE ONLY public.admin_redis_metric ALTER COLUMN "uptimeSeconds" SET (pg_attver=27920768);
ALTER TABLE ONLY public.admin_redis_metric ALTER COLUMN "capturedAt" SET (pg_attver=27920768);


--
-- Name: assistant_provider; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.assistant_provider (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    label text NOT NULL,
    "baseUrl" text NOT NULL,
    "apiKeyEncrypted" text,
    "defaultModel" text,
    active boolean DEFAULT false NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.assistant_provider ALTER COLUMN id SET (pg_attver=6461073152);
ALTER TABLE ONLY public.assistant_provider ALTER COLUMN label SET (pg_attver=6461073152);
ALTER TABLE ONLY public.assistant_provider ALTER COLUMN "baseUrl" SET (pg_attver=6461073152);
ALTER TABLE ONLY public.assistant_provider ALTER COLUMN "apiKeyEncrypted" SET (pg_attver=6461073152);
ALTER TABLE ONLY public.assistant_provider ALTER COLUMN "defaultModel" SET (pg_attver=6461073152);
ALTER TABLE ONLY public.assistant_provider ALTER COLUMN active SET (pg_attver=6461073152);
ALTER TABLE ONLY public.assistant_provider ALTER COLUMN "createdAt" SET (pg_attver=6461073152);
ALTER TABLE ONLY public.assistant_provider ALTER COLUMN "updatedAt" SET (pg_attver=6461073152);


--
-- Name: audit_event; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_event (
    id bigint NOT NULL,
    "organizationId" text,
    "actorUserId" text,
    "targetUserId" text,
    action text NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT audit_event_platform_actor_required CHECK ((("organizationId" IS NOT NULL) OR (("actorUserId" IS NOT NULL) AND (action ~~ 'platform.%'::text))))
);
ALTER TABLE ONLY public.audit_event ALTER COLUMN id SET (pg_attver=27186384);
ALTER TABLE ONLY public.audit_event ALTER COLUMN "organizationId" SET (pg_attver=27186384);
ALTER TABLE ONLY public.audit_event ALTER COLUMN "actorUserId" SET (pg_attver=27186384);
ALTER TABLE ONLY public.audit_event ALTER COLUMN "targetUserId" SET (pg_attver=27186384);
ALTER TABLE ONLY public.audit_event ALTER COLUMN action SET (pg_attver=27186384);
ALTER TABLE ONLY public.audit_event ALTER COLUMN details SET (pg_attver=27186384);
ALTER TABLE ONLY public.audit_event ALTER COLUMN "createdAt" SET (pg_attver=27186384);


--
-- Name: audit_event_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.audit_event_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: audit_event_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.audit_event_id_seq OWNED BY public.audit_event.id;


--
-- Name: backup; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.backup (
    id text NOT NULL,
    "organizationId" text,
    "projectId" text,
    "targetType" text NOT NULL,
    "targetId" text,
    status text DEFAULT 'pending'::text NOT NULL,
    "storageKey" text,
    "storageProvider" text,
    "sizeBytes" bigint DEFAULT 0 NOT NULL,
    "errorMessage" text,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "expiresAt" timestamp with time zone NOT NULL,
    CONSTRAINT "backup_sizeBytes_check" CHECK (("sizeBytes" >= 0)),
    CONSTRAINT backup_status_values CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'completed'::text, 'failed'::text]))),
    CONSTRAINT "backup_storageProvider_check" CHECK (("storageProvider" = ANY (ARRAY['s3'::text, 'local'::text]))),
    CONSTRAINT backup_target_type_values CHECK (("targetType" = ANY (ARRAY['database'::text, 'volume'::text, 'platform'::text])))
);
ALTER TABLE ONLY public.backup ALTER COLUMN id SET (pg_attver=27680424);
ALTER TABLE ONLY public.backup ALTER COLUMN "organizationId" SET (pg_attver=27680424);
ALTER TABLE ONLY public.backup ALTER COLUMN "projectId" SET (pg_attver=27680424);
ALTER TABLE ONLY public.backup ALTER COLUMN "targetType" SET (pg_attver=27680424);
ALTER TABLE ONLY public.backup ALTER COLUMN "targetId" SET (pg_attver=27680424);
ALTER TABLE ONLY public.backup ALTER COLUMN status SET (pg_attver=27680424);
ALTER TABLE ONLY public.backup ALTER COLUMN "storageKey" SET (pg_attver=27680424);
ALTER TABLE ONLY public.backup ALTER COLUMN "storageProvider" SET (pg_attver=27680424);
ALTER TABLE ONLY public.backup ALTER COLUMN "sizeBytes" SET (pg_attver=27680424);
ALTER TABLE ONLY public.backup ALTER COLUMN "errorMessage" SET (pg_attver=27680424);
ALTER TABLE ONLY public.backup ALTER COLUMN "createdAt" SET (pg_attver=27680424);
ALTER TABLE ONLY public.backup ALTER COLUMN "updatedAt" SET (pg_attver=27680424);
ALTER TABLE ONLY public.backup ALTER COLUMN "expiresAt" SET (pg_attver=27680424);


--
-- Name: build_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.build_log (
    "deploymentId" text NOT NULL,
    sequence integer NOT NULL,
    message text NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.build_log ALTER COLUMN "deploymentId" SET (pg_attver=27345040);
ALTER TABLE ONLY public.build_log ALTER COLUMN sequence SET (pg_attver=27345040);
ALTER TABLE ONLY public.build_log ALTER COLUMN message SET (pg_attver=27345040);
ALTER TABLE ONLY public.build_log ALTER COLUMN "createdAt" SET (pg_attver=27345040);


--
-- Name: cache; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cache (
    key character varying(255) NOT NULL,
    value text NOT NULL,
    expiration timestamp(6) without time zone NOT NULL
);
ALTER TABLE ONLY public.cache ALTER COLUMN key SET (pg_attver=8128302656);
ALTER TABLE ONLY public.cache ALTER COLUMN value SET (pg_attver=8128302656);
ALTER TABLE ONLY public.cache ALTER COLUMN expiration SET (pg_attver=8128302656);


--
-- Name: cache_locks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cache_locks (
    key character varying(255) NOT NULL,
    owner character varying(255) NOT NULL,
    expiration timestamp(6) without time zone NOT NULL
);
ALTER TABLE ONLY public.cache_locks ALTER COLUMN key SET (pg_attver=8128318608);
ALTER TABLE ONLY public.cache_locks ALTER COLUMN owner SET (pg_attver=8128318608);
ALTER TABLE ONLY public.cache_locks ALTER COLUMN expiration SET (pg_attver=8128318608);


--
-- Name: custom_domain; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.custom_domain (
    id text NOT NULL,
    "serviceId" text NOT NULL,
    hostname text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    "verificationToken" text NOT NULL,
    "certificateStatus" text DEFAULT 'pending'::text NOT NULL,
    "verifiedAt" timestamp with time zone,
    "lastError" text,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "custom_domain_certificateStatus_check" CHECK (("certificateStatus" = ANY (ARRAY['pending'::text, 'issued'::text, 'failed'::text]))),
    CONSTRAINT custom_domain_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text, 'failed'::text])))
);
ALTER TABLE ONLY public.custom_domain ALTER COLUMN id SET (pg_attver=27573408);
ALTER TABLE ONLY public.custom_domain ALTER COLUMN "serviceId" SET (pg_attver=27573408);
ALTER TABLE ONLY public.custom_domain ALTER COLUMN hostname SET (pg_attver=27573408);
ALTER TABLE ONLY public.custom_domain ALTER COLUMN status SET (pg_attver=27573408);
ALTER TABLE ONLY public.custom_domain ALTER COLUMN "verificationToken" SET (pg_attver=27573408);
ALTER TABLE ONLY public.custom_domain ALTER COLUMN "certificateStatus" SET (pg_attver=27573408);
ALTER TABLE ONLY public.custom_domain ALTER COLUMN "verifiedAt" SET (pg_attver=27573408);
ALTER TABLE ONLY public.custom_domain ALTER COLUMN "lastError" SET (pg_attver=27573408);
ALTER TABLE ONLY public.custom_domain ALTER COLUMN "createdAt" SET (pg_attver=27573408);
ALTER TABLE ONLY public.custom_domain ALTER COLUMN "updatedAt" SET (pg_attver=27573408);


--
-- Name: database; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.database (
    id text NOT NULL,
    "projectId" text NOT NULL,
    engine text DEFAULT 'postgres'::text NOT NULL,
    version text DEFAULT '16'::text NOT NULL,
    "databaseName" text DEFAULT 'app'::text NOT NULL,
    username text DEFAULT 'app'::text NOT NULL,
    "encryptedPassword" text NOT NULL,
    "storageLimitMb" integer DEFAULT 1024 NOT NULL,
    status text DEFAULT 'provisioning'::text NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "phpMyAdminHostname" text,
    CONSTRAINT database_engine_check CHECK ((engine = ANY (ARRAY['postgres'::text, 'mysql'::text]))),
    CONSTRAINT database_status_check CHECK ((status = ANY (ARRAY['provisioning'::text, 'running'::text, 'stopped'::text, 'failed'::text]))),
    CONSTRAINT "database_storageLimitMb_check" CHECK ((("storageLimitMb" > 0) AND ("storageLimitMb" <= 1024))),
    CONSTRAINT database_version_check CHECK ((((engine = 'postgres'::text) AND (version = '16'::text)) OR ((engine = 'mysql'::text) AND (version = '8'::text))))
);
ALTER TABLE ONLY public.database ALTER COLUMN id SET (pg_attver=27488160);
ALTER TABLE ONLY public.database ALTER COLUMN "projectId" SET (pg_attver=27488160);
ALTER TABLE ONLY public.database ALTER COLUMN engine SET (pg_attver=27488160);
ALTER TABLE ONLY public.database ALTER COLUMN version SET (pg_attver=27488160);
ALTER TABLE ONLY public.database ALTER COLUMN "databaseName" SET (pg_attver=27488160);
ALTER TABLE ONLY public.database ALTER COLUMN username SET (pg_attver=27488160);
ALTER TABLE ONLY public.database ALTER COLUMN "encryptedPassword" SET (pg_attver=27488160);
ALTER TABLE ONLY public.database ALTER COLUMN "storageLimitMb" SET (pg_attver=27488160);
ALTER TABLE ONLY public.database ALTER COLUMN status SET (pg_attver=27488160);
ALTER TABLE ONLY public.database ALTER COLUMN "createdAt" SET (pg_attver=27488160);
ALTER TABLE ONLY public.database ALTER COLUMN "updatedAt" SET (pg_attver=27488160);
ALTER TABLE ONLY public.database ALTER COLUMN "phpMyAdminHostname" SET (pg_attver=181921312);


--
-- Name: database_proxy; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.database_proxy (
    "databaseId" text NOT NULL,
    port integer NOT NULL,
    allowlist text[] NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT database_proxy_allowlist_check CHECK ((cardinality(allowlist) > 0)),
    CONSTRAINT database_proxy_port_check CHECK (((port >= 20000) AND (port <= 29999)))
);
ALTER TABLE ONLY public.database_proxy ALTER COLUMN "databaseId" SET (pg_attver=27535008);
ALTER TABLE ONLY public.database_proxy ALTER COLUMN port SET (pg_attver=27535008);
ALTER TABLE ONLY public.database_proxy ALTER COLUMN allowlist SET (pg_attver=27535008);
ALTER TABLE ONLY public.database_proxy ALTER COLUMN "createdAt" SET (pg_attver=27535008);
ALTER TABLE ONLY public.database_proxy ALTER COLUMN "updatedAt" SET (pg_attver=27535008);


--
-- Name: deployment; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.deployment (
    id text NOT NULL,
    "serviceId" text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    "commitSha" text,
    "imageRef" text,
    "buildLogKey" text,
    "runtimeLogKey" text,
    "errorMessage" text,
    "createdBy" text,
    "startedAt" timestamp with time zone,
    "finishedAt" timestamp with time zone,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "envRevision" integer DEFAULT 0 NOT NULL,
    CONSTRAINT deployment_status_values CHECK ((status = ANY (ARRAY['queued'::text, 'building'::text, 'deploying'::text, 'running'::text, 'failed'::text, 'cancelled'::text])))
);
ALTER TABLE ONLY public.deployment ALTER COLUMN id SET (pg_attver=27312312);
ALTER TABLE ONLY public.deployment ALTER COLUMN "serviceId" SET (pg_attver=27312312);
ALTER TABLE ONLY public.deployment ALTER COLUMN status SET (pg_attver=27312312);
ALTER TABLE ONLY public.deployment ALTER COLUMN "commitSha" SET (pg_attver=27312312);
ALTER TABLE ONLY public.deployment ALTER COLUMN "imageRef" SET (pg_attver=27312312);
ALTER TABLE ONLY public.deployment ALTER COLUMN "buildLogKey" SET (pg_attver=27312312);
ALTER TABLE ONLY public.deployment ALTER COLUMN "runtimeLogKey" SET (pg_attver=27312312);
ALTER TABLE ONLY public.deployment ALTER COLUMN "errorMessage" SET (pg_attver=27312312);
ALTER TABLE ONLY public.deployment ALTER COLUMN "createdBy" SET (pg_attver=27312312);
ALTER TABLE ONLY public.deployment ALTER COLUMN "startedAt" SET (pg_attver=27312312);
ALTER TABLE ONLY public.deployment ALTER COLUMN "finishedAt" SET (pg_attver=27312312);
ALTER TABLE ONLY public.deployment ALTER COLUMN "createdAt" SET (pg_attver=27312312);
ALTER TABLE ONLY public.deployment ALTER COLUMN "envRevision" SET (pg_attver=27450624);


--
-- Name: email_outbox; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_outbox (
    id text NOT NULL,
    "toEmail" text NOT NULL,
    subject text NOT NULL,
    html text NOT NULL,
    text text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    provider text,
    "providerMessageId" text,
    attempts integer DEFAULT 0 NOT NULL,
    "nextAttemptAt" timestamp with time zone DEFAULT now() NOT NULL,
    "lastError" text,
    "sentAt" timestamp with time zone,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT email_outbox_provider_check CHECK ((provider = ANY (ARRAY['resend'::text, 'mailjet'::text]))),
    CONSTRAINT email_outbox_status_check CHECK ((status = ANY (ARRAY['queued'::text, 'sending'::text, 'sent'::text, 'failed'::text])))
);
ALTER TABLE ONLY public.email_outbox ALTER COLUMN id SET (pg_attver=1774722216);
ALTER TABLE ONLY public.email_outbox ALTER COLUMN "toEmail" SET (pg_attver=1774722216);
ALTER TABLE ONLY public.email_outbox ALTER COLUMN subject SET (pg_attver=1774722216);
ALTER TABLE ONLY public.email_outbox ALTER COLUMN html SET (pg_attver=1774722216);
ALTER TABLE ONLY public.email_outbox ALTER COLUMN text SET (pg_attver=1774722216);
ALTER TABLE ONLY public.email_outbox ALTER COLUMN status SET (pg_attver=1774722216);
ALTER TABLE ONLY public.email_outbox ALTER COLUMN provider SET (pg_attver=1774722216);
ALTER TABLE ONLY public.email_outbox ALTER COLUMN "providerMessageId" SET (pg_attver=1774722216);
ALTER TABLE ONLY public.email_outbox ALTER COLUMN attempts SET (pg_attver=1774722216);
ALTER TABLE ONLY public.email_outbox ALTER COLUMN "nextAttemptAt" SET (pg_attver=1774722216);
ALTER TABLE ONLY public.email_outbox ALTER COLUMN "lastError" SET (pg_attver=1774722216);
ALTER TABLE ONLY public.email_outbox ALTER COLUMN "sentAt" SET (pg_attver=1774722216);
ALTER TABLE ONLY public.email_outbox ALTER COLUMN "createdAt" SET (pg_attver=1774722216);
ALTER TABLE ONLY public.email_outbox ALTER COLUMN "updatedAt" SET (pg_attver=1774722216);


--
-- Name: email_provider; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_provider (
    provider text NOT NULL,
    enabled boolean DEFAULT false NOT NULL,
    priority integer DEFAULT 1 NOT NULL,
    "apiKeyEncrypted" text,
    "apiSecretEncrypted" text,
    "fromEmail" text DEFAULT ''::text NOT NULL,
    "fromName" text DEFAULT 'Stealth'::text NOT NULL,
    "monthlyLimit" integer DEFAULT 3000 NOT NULL,
    "dailyLimit" integer DEFAULT 100 NOT NULL,
    "usedMonth" integer DEFAULT 0 NOT NULL,
    "usedDay" integer DEFAULT 0 NOT NULL,
    "quotaMonth" text DEFAULT ''::text NOT NULL,
    "quotaDay" text DEFAULT ''::text NOT NULL,
    "lastError" text,
    "lastTestedAt" timestamp with time zone,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "email_provider_dailyLimit_check" CHECK (("dailyLimit" > 0)),
    CONSTRAINT "email_provider_monthlyLimit_check" CHECK (("monthlyLimit" > 0)),
    CONSTRAINT email_provider_priority_check CHECK (((priority >= 1) AND (priority <= 9))),
    CONSTRAINT email_provider_provider_check CHECK ((provider = ANY (ARRAY['resend'::text, 'mailjet'::text])))
);
ALTER TABLE ONLY public.email_provider ALTER COLUMN provider SET (pg_attver=1774550440);
ALTER TABLE ONLY public.email_provider ALTER COLUMN enabled SET (pg_attver=1774550440);
ALTER TABLE ONLY public.email_provider ALTER COLUMN priority SET (pg_attver=1774550440);
ALTER TABLE ONLY public.email_provider ALTER COLUMN "apiKeyEncrypted" SET (pg_attver=1774550440);
ALTER TABLE ONLY public.email_provider ALTER COLUMN "apiSecretEncrypted" SET (pg_attver=1774550440);
ALTER TABLE ONLY public.email_provider ALTER COLUMN "fromEmail" SET (pg_attver=1774550440);
ALTER TABLE ONLY public.email_provider ALTER COLUMN "fromName" SET (pg_attver=1774550440);
ALTER TABLE ONLY public.email_provider ALTER COLUMN "monthlyLimit" SET (pg_attver=1774550440);
ALTER TABLE ONLY public.email_provider ALTER COLUMN "dailyLimit" SET (pg_attver=1774550440);
ALTER TABLE ONLY public.email_provider ALTER COLUMN "usedMonth" SET (pg_attver=1774550440);
ALTER TABLE ONLY public.email_provider ALTER COLUMN "usedDay" SET (pg_attver=1774550440);
ALTER TABLE ONLY public.email_provider ALTER COLUMN "quotaMonth" SET (pg_attver=1774550440);
ALTER TABLE ONLY public.email_provider ALTER COLUMN "quotaDay" SET (pg_attver=1774550440);
ALTER TABLE ONLY public.email_provider ALTER COLUMN "lastError" SET (pg_attver=1774550440);
ALTER TABLE ONLY public.email_provider ALTER COLUMN "lastTestedAt" SET (pg_attver=1774550440);
ALTER TABLE ONLY public.email_provider ALTER COLUMN "createdAt" SET (pg_attver=1774550440);
ALTER TABLE ONLY public.email_provider ALTER COLUMN "updatedAt" SET (pg_attver=1774550440);


--
-- Name: environment_variable; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.environment_variable (
    id text NOT NULL,
    "serviceId" text NOT NULL,
    key text NOT NULL,
    "valueCiphertext" text NOT NULL,
    "createdBy" text,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.environment_variable ALTER COLUMN id SET (pg_attver=27423112);
ALTER TABLE ONLY public.environment_variable ALTER COLUMN "serviceId" SET (pg_attver=27423112);
ALTER TABLE ONLY public.environment_variable ALTER COLUMN key SET (pg_attver=27423112);
ALTER TABLE ONLY public.environment_variable ALTER COLUMN "valueCiphertext" SET (pg_attver=27423112);
ALTER TABLE ONLY public.environment_variable ALTER COLUMN "createdBy" SET (pg_attver=27423112);
ALTER TABLE ONLY public.environment_variable ALTER COLUMN "createdAt" SET (pg_attver=27423112);
ALTER TABLE ONLY public.environment_variable ALTER COLUMN "updatedAt" SET (pg_attver=27423112);


--
-- Name: failed_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.failed_jobs (
    id bigint NOT NULL,
    job_id character varying(36) NOT NULL,
    connection character varying(255) NOT NULL,
    queue character varying(255) NOT NULL,
    payload text NOT NULL,
    error text NOT NULL,
    failed_at timestamp(6) without time zone NOT NULL
);
ALTER TABLE ONLY public.failed_jobs ALTER COLUMN id SET (pg_attver=8128370680);
ALTER TABLE ONLY public.failed_jobs ALTER COLUMN job_id SET (pg_attver=8128370680);
ALTER TABLE ONLY public.failed_jobs ALTER COLUMN connection SET (pg_attver=8128370680);
ALTER TABLE ONLY public.failed_jobs ALTER COLUMN queue SET (pg_attver=8128370680);
ALTER TABLE ONLY public.failed_jobs ALTER COLUMN payload SET (pg_attver=8128370680);
ALTER TABLE ONLY public.failed_jobs ALTER COLUMN error SET (pg_attver=8128370680);
ALTER TABLE ONLY public.failed_jobs ALTER COLUMN failed_at SET (pg_attver=8128370680);


--
-- Name: failed_jobs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.failed_jobs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: failed_jobs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.failed_jobs_id_seq OWNED BY public.failed_jobs.id;


--
-- Name: invitation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.invitation (
    id text DEFAULT gen_random_uuid() NOT NULL,
    "organizationId" text NOT NULL,
    email text NOT NULL,
    role text,
    status text DEFAULT 'pending'::text NOT NULL,
    "expiresAt" timestamp with time zone NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "inviterId" text NOT NULL
);
ALTER TABLE ONLY public.invitation ALTER COLUMN id SET (pg_attver=27043664);
ALTER TABLE ONLY public.invitation ALTER COLUMN "organizationId" SET (pg_attver=27043664);
ALTER TABLE ONLY public.invitation ALTER COLUMN email SET (pg_attver=27043664);
ALTER TABLE ONLY public.invitation ALTER COLUMN role SET (pg_attver=27043664);
ALTER TABLE ONLY public.invitation ALTER COLUMN status SET (pg_attver=27043664);
ALTER TABLE ONLY public.invitation ALTER COLUMN "expiresAt" SET (pg_attver=27043664);
ALTER TABLE ONLY public.invitation ALTER COLUMN "createdAt" SET (pg_attver=27043664);
ALTER TABLE ONLY public.invitation ALTER COLUMN "inviterId" SET (pg_attver=27043664);


--
-- Name: job; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.job (
    id text NOT NULL,
    type text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    "runAt" timestamp with time zone DEFAULT now() NOT NULL,
    "lockedAt" timestamp with time zone,
    "lastError" text,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT job_status_values CHECK ((status = ANY (ARRAY['queued'::text, 'running'::text, 'succeeded'::text, 'failed'::text, 'cancelled'::text])))
);
ALTER TABLE ONLY public.job ALTER COLUMN id SET (pg_attver=27363432);
ALTER TABLE ONLY public.job ALTER COLUMN type SET (pg_attver=27363432);
ALTER TABLE ONLY public.job ALTER COLUMN payload SET (pg_attver=27363432);
ALTER TABLE ONLY public.job ALTER COLUMN status SET (pg_attver=27363432);
ALTER TABLE ONLY public.job ALTER COLUMN attempts SET (pg_attver=27363432);
ALTER TABLE ONLY public.job ALTER COLUMN "runAt" SET (pg_attver=27363432);
ALTER TABLE ONLY public.job ALTER COLUMN "lockedAt" SET (pg_attver=27363432);
ALTER TABLE ONLY public.job ALTER COLUMN "lastError" SET (pg_attver=27363432);
ALTER TABLE ONLY public.job ALTER COLUMN "createdAt" SET (pg_attver=27363432);
ALTER TABLE ONLY public.job ALTER COLUMN "updatedAt" SET (pg_attver=27363432);


--
-- Name: job_batch_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.job_batch_jobs (
    batch_id character varying(36) NOT NULL,
    job_id character varying(36) NOT NULL,
    status character varying(16) NOT NULL
);
ALTER TABLE ONLY public.job_batch_jobs ALTER COLUMN batch_id SET (pg_attver=8128407328);
ALTER TABLE ONLY public.job_batch_jobs ALTER COLUMN job_id SET (pg_attver=8128407328);
ALTER TABLE ONLY public.job_batch_jobs ALTER COLUMN status SET (pg_attver=8128407328);


--
-- Name: job_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.job_batches (
    id character varying(36) NOT NULL,
    name character varying(255),
    total_jobs integer NOT NULL,
    pending_jobs integer NOT NULL,
    failed_jobs integer NOT NULL,
    options text NOT NULL,
    created_at timestamp(6) without time zone NOT NULL,
    cancelled_at timestamp(6) without time zone,
    finished_at timestamp(6) without time zone
);
ALTER TABLE ONLY public.job_batches ALTER COLUMN id SET (pg_attver=8128392424);
ALTER TABLE ONLY public.job_batches ALTER COLUMN name SET (pg_attver=8128392424);
ALTER TABLE ONLY public.job_batches ALTER COLUMN total_jobs SET (pg_attver=8128392424);
ALTER TABLE ONLY public.job_batches ALTER COLUMN pending_jobs SET (pg_attver=8128392424);
ALTER TABLE ONLY public.job_batches ALTER COLUMN failed_jobs SET (pg_attver=8128392424);
ALTER TABLE ONLY public.job_batches ALTER COLUMN options SET (pg_attver=8128392424);
ALTER TABLE ONLY public.job_batches ALTER COLUMN created_at SET (pg_attver=8128392424);
ALTER TABLE ONLY public.job_batches ALTER COLUMN cancelled_at SET (pg_attver=8128392424);
ALTER TABLE ONLY public.job_batches ALTER COLUMN finished_at SET (pg_attver=8128392424);


--
-- Name: jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.jobs (
    id bigint NOT NULL,
    queue character varying(255) NOT NULL,
    payload text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    reserved_at timestamp(6) without time zone,
    available_at timestamp(6) without time zone NOT NULL,
    created_at timestamp(6) without time zone NOT NULL
);
ALTER TABLE ONLY public.jobs ALTER COLUMN id SET (pg_attver=8128340176);
ALTER TABLE ONLY public.jobs ALTER COLUMN queue SET (pg_attver=8128340176);
ALTER TABLE ONLY public.jobs ALTER COLUMN payload SET (pg_attver=8128340176);
ALTER TABLE ONLY public.jobs ALTER COLUMN attempts SET (pg_attver=8128340176);
ALTER TABLE ONLY public.jobs ALTER COLUMN reserved_at SET (pg_attver=8128340176);
ALTER TABLE ONLY public.jobs ALTER COLUMN available_at SET (pg_attver=8128340176);
ALTER TABLE ONLY public.jobs ALTER COLUMN created_at SET (pg_attver=8128340176);


--
-- Name: jobs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.jobs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: jobs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.jobs_id_seq OWNED BY public.jobs.id;


--
-- Name: member; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.member (
    id text DEFAULT gen_random_uuid() NOT NULL,
    "organizationId" text NOT NULL,
    "userId" text NOT NULL,
    role text DEFAULT 'member'::text NOT NULL,
    "createdAt" timestamp with time zone NOT NULL
);
ALTER TABLE ONLY public.member ALTER COLUMN id SET (pg_attver=27063632);
ALTER TABLE ONLY public.member ALTER COLUMN "organizationId" SET (pg_attver=27063632);
ALTER TABLE ONLY public.member ALTER COLUMN "userId" SET (pg_attver=27063632);
ALTER TABLE ONLY public.member ALTER COLUMN role SET (pg_attver=27063632);
ALTER TABLE ONLY public.member ALTER COLUMN "createdAt" SET (pg_attver=27063632);


--
-- Name: migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.migrations (
    id integer NOT NULL,
    migration text NOT NULL,
    batch integer NOT NULL
);
ALTER TABLE ONLY public.migrations ALTER COLUMN id SET (pg_attver=8128188808);
ALTER TABLE ONLY public.migrations ALTER COLUMN migration SET (pg_attver=8128188808);
ALTER TABLE ONLY public.migrations ALTER COLUMN batch SET (pg_attver=8128188808);


--
-- Name: migrations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.migrations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: migrations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.migrations_id_seq OWNED BY public.migrations.id;


--
-- Name: node; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.node (
    id text NOT NULL,
    name text NOT NULL,
    "baseUrl" text NOT NULL,
    "tokenHash" text NOT NULL,
    status text DEFAULT 'unknown'::text NOT NULL,
    "lastSeenAt" timestamp with time zone,
    capacity jsonb DEFAULT '{}'::jsonb NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT node_status_values CHECK ((status = ANY (ARRAY['unknown'::text, 'healthy'::text, 'unhealthy'::text])))
);
ALTER TABLE ONLY public.node ALTER COLUMN id SET (pg_attver=27394408);
ALTER TABLE ONLY public.node ALTER COLUMN name SET (pg_attver=27394408);
ALTER TABLE ONLY public.node ALTER COLUMN "baseUrl" SET (pg_attver=27394408);
ALTER TABLE ONLY public.node ALTER COLUMN "tokenHash" SET (pg_attver=27394408);
ALTER TABLE ONLY public.node ALTER COLUMN status SET (pg_attver=27394408);
ALTER TABLE ONLY public.node ALTER COLUMN "lastSeenAt" SET (pg_attver=27394408);
ALTER TABLE ONLY public.node ALTER COLUMN capacity SET (pg_attver=27394408);
ALTER TABLE ONLY public.node ALTER COLUMN "createdAt" SET (pg_attver=27394408);


--
-- Name: node_host_metric; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.node_host_metric (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "nodeId" text NOT NULL,
    "cpuPercent" numeric(5,2) NOT NULL,
    "memoryUsedMb" integer NOT NULL,
    "memoryTotalMb" integer NOT NULL,
    "storageUsedMb" integer NOT NULL,
    "storageTotalMb" integer NOT NULL,
    "capturedAt" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.node_host_metric ALTER COLUMN id SET (pg_attver=27876464);
ALTER TABLE ONLY public.node_host_metric ALTER COLUMN "nodeId" SET (pg_attver=27876464);
ALTER TABLE ONLY public.node_host_metric ALTER COLUMN "cpuPercent" SET (pg_attver=27876464);
ALTER TABLE ONLY public.node_host_metric ALTER COLUMN "memoryUsedMb" SET (pg_attver=27876464);
ALTER TABLE ONLY public.node_host_metric ALTER COLUMN "memoryTotalMb" SET (pg_attver=27876464);
ALTER TABLE ONLY public.node_host_metric ALTER COLUMN "storageUsedMb" SET (pg_attver=27876464);
ALTER TABLE ONLY public.node_host_metric ALTER COLUMN "storageTotalMb" SET (pg_attver=27876464);
ALTER TABLE ONLY public.node_host_metric ALTER COLUMN "capturedAt" SET (pg_attver=27876464);


--
-- Name: oauth_provider_config; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.oauth_provider_config (
    provider text NOT NULL,
    "clientId" text NOT NULL,
    "clientSecret" text NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.oauth_provider_config ALTER COLUMN provider SET (pg_attver=27996512);
ALTER TABLE ONLY public.oauth_provider_config ALTER COLUMN "clientId" SET (pg_attver=27996512);
ALTER TABLE ONLY public.oauth_provider_config ALTER COLUMN "clientSecret" SET (pg_attver=27996512);
ALTER TABLE ONLY public.oauth_provider_config ALTER COLUMN "createdAt" SET (pg_attver=27996512);
ALTER TABLE ONLY public.oauth_provider_config ALTER COLUMN "updatedAt" SET (pg_attver=27996512);


--
-- Name: organization; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.organization (
    id text DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    logo text,
    "createdAt" timestamp with time zone NOT NULL,
    metadata text,
    "suspendedAt" timestamp with time zone
);
ALTER TABLE ONLY public.organization ALTER COLUMN id SET (pg_attver=27078576);
ALTER TABLE ONLY public.organization ALTER COLUMN name SET (pg_attver=27078576);
ALTER TABLE ONLY public.organization ALTER COLUMN slug SET (pg_attver=27078576);
ALTER TABLE ONLY public.organization ALTER COLUMN logo SET (pg_attver=27078576);
ALTER TABLE ONLY public.organization ALTER COLUMN "createdAt" SET (pg_attver=27078576);
ALTER TABLE ONLY public.organization ALTER COLUMN metadata SET (pg_attver=27078576);
ALTER TABLE ONLY public.organization ALTER COLUMN "suspendedAt" SET (pg_attver=27865888);


--
-- Name: platform_schema_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.platform_schema_migrations (
    id text NOT NULL,
    applied_at timestamp with time zone DEFAULT now() NOT NULL,
    checksum text
);
ALTER TABLE ONLY public.platform_schema_migrations ALTER COLUMN id SET (pg_attver=26585656);
ALTER TABLE ONLY public.platform_schema_migrations ALTER COLUMN applied_at SET (pg_attver=26585656);
ALTER TABLE ONLY public.platform_schema_migrations ALTER COLUMN checksum SET (pg_attver=7353317104);


--
-- Name: project; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.project (
    id text NOT NULL,
    "organizationId" text NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.project ALTER COLUMN id SET (pg_attver=27234008);
ALTER TABLE ONLY public.project ALTER COLUMN "organizationId" SET (pg_attver=27234008);
ALTER TABLE ONLY public.project ALTER COLUMN name SET (pg_attver=27234008);
ALTER TABLE ONLY public.project ALTER COLUMN slug SET (pg_attver=27234008);
ALTER TABLE ONLY public.project ALTER COLUMN "createdAt" SET (pg_attver=27234008);
ALTER TABLE ONLY public.project ALTER COLUMN "updatedAt" SET (pg_attver=27234008);


--
-- Name: restore; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.restore (
    id text NOT NULL,
    "organizationId" text NOT NULL,
    "projectId" text,
    "backupId" text,
    "targetType" text NOT NULL,
    "targetId" text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    "errorMessage" text,
    "createdBy" text,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "startedAt" timestamp with time zone,
    "finishedAt" timestamp with time zone,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT restore_status_values CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'completed'::text, 'failed'::text]))),
    CONSTRAINT restore_target_type_values CHECK (("targetType" = ANY (ARRAY['database'::text, 'volume'::text])))
);
ALTER TABLE ONLY public.restore ALTER COLUMN id SET (pg_attver=27726704);
ALTER TABLE ONLY public.restore ALTER COLUMN "organizationId" SET (pg_attver=27726704);
ALTER TABLE ONLY public.restore ALTER COLUMN "projectId" SET (pg_attver=27726704);
ALTER TABLE ONLY public.restore ALTER COLUMN "backupId" SET (pg_attver=27726704);
ALTER TABLE ONLY public.restore ALTER COLUMN "targetType" SET (pg_attver=27726704);
ALTER TABLE ONLY public.restore ALTER COLUMN "targetId" SET (pg_attver=27726704);
ALTER TABLE ONLY public.restore ALTER COLUMN status SET (pg_attver=27726704);
ALTER TABLE ONLY public.restore ALTER COLUMN "errorMessage" SET (pg_attver=27726704);
ALTER TABLE ONLY public.restore ALTER COLUMN "createdBy" SET (pg_attver=27726704);
ALTER TABLE ONLY public.restore ALTER COLUMN "createdAt" SET (pg_attver=27726704);
ALTER TABLE ONLY public.restore ALTER COLUMN "startedAt" SET (pg_attver=27726704);
ALTER TABLE ONLY public.restore ALTER COLUMN "finishedAt" SET (pg_attver=27726704);
ALTER TABLE ONLY public.restore ALTER COLUMN "updatedAt" SET (pg_attver=27726704);


--
-- Name: scan_finding; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.scan_finding (
    id text NOT NULL,
    "deploymentId" text NOT NULL,
    scanner text NOT NULL,
    severity text NOT NULL,
    title text NOT NULL,
    details jsonb DEFAULT '{}'::jsonb NOT NULL,
    urgent boolean DEFAULT false NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT scan_finding_scanner_values CHECK ((scanner = ANY (ARRAY['trivy'::text, 'clamav'::text]))),
    CONSTRAINT scan_finding_severity_values CHECK ((severity = ANY (ARRAY['critical'::text, 'high'::text, 'medium'::text, 'low'::text, 'info'::text, 'unknown'::text])))
);
ALTER TABLE ONLY public.scan_finding ALTER COLUMN id SET (pg_attver=27776800);
ALTER TABLE ONLY public.scan_finding ALTER COLUMN "deploymentId" SET (pg_attver=27776800);
ALTER TABLE ONLY public.scan_finding ALTER COLUMN scanner SET (pg_attver=27776800);
ALTER TABLE ONLY public.scan_finding ALTER COLUMN severity SET (pg_attver=27776800);
ALTER TABLE ONLY public.scan_finding ALTER COLUMN title SET (pg_attver=27776800);
ALTER TABLE ONLY public.scan_finding ALTER COLUMN details SET (pg_attver=27776800);
ALTER TABLE ONLY public.scan_finding ALTER COLUMN urgent SET (pg_attver=27776800);
ALTER TABLE ONLY public.scan_finding ALTER COLUMN "createdAt" SET (pg_attver=27776800);


--
-- Name: service; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.service (
    id text NOT NULL,
    "projectId" text NOT NULL,
    name text NOT NULL,
    slug text NOT NULL,
    "repoUrl" text NOT NULL,
    branch text DEFAULT 'main'::text NOT NULL,
    "dockerfilePath" text DEFAULT 'Dockerfile'::text NOT NULL,
    "containerPort" integer DEFAULT 3000 NOT NULL,
    "healthPath" text,
    status text DEFAULT 'not_deployed'::text NOT NULL,
    "platformHostname" text NOT NULL,
    "cpuLimit" numeric(4,2) DEFAULT 0.5 NOT NULL,
    "memoryLimitMb" integer DEFAULT 512 NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    "envRevision" integer DEFAULT 0 NOT NULL,
    "suspendedFromStatus" text,
    "organizationSuspended" boolean DEFAULT false NOT NULL,
    "autoDeploy" boolean DEFAULT true NOT NULL,
    "lastAutoDeploySha" text,
    "previewOfServiceId" text,
    "previewExpiresAt" timestamp with time zone,
    CONSTRAINT service_container_port_range CHECK ((("containerPort" >= 1) AND ("containerPort" <= 65535))),
    CONSTRAINT service_status_values CHECK ((status = ANY (ARRAY['not_deployed'::text, 'deploying'::text, 'running'::text, 'stopped'::text, 'failed'::text, 'suspended'::text]))),
    CONSTRAINT service_suspended_from_status_values CHECK ((("suspendedFromStatus" IS NULL) OR ("suspendedFromStatus" = ANY (ARRAY['running'::text, 'stopped'::text, 'not_deployed'::text, 'failed'::text, 'deploying'::text]))))
);
ALTER TABLE ONLY public.service ALTER COLUMN id SET (pg_attver=27269648);
ALTER TABLE ONLY public.service ALTER COLUMN "projectId" SET (pg_attver=27269648);
ALTER TABLE ONLY public.service ALTER COLUMN name SET (pg_attver=27269648);
ALTER TABLE ONLY public.service ALTER COLUMN slug SET (pg_attver=27269648);
ALTER TABLE ONLY public.service ALTER COLUMN "repoUrl" SET (pg_attver=27269648);
ALTER TABLE ONLY public.service ALTER COLUMN branch SET (pg_attver=27269648);
ALTER TABLE ONLY public.service ALTER COLUMN "dockerfilePath" SET (pg_attver=27269648);
ALTER TABLE ONLY public.service ALTER COLUMN "containerPort" SET (pg_attver=27269648);
ALTER TABLE ONLY public.service ALTER COLUMN "healthPath" SET (pg_attver=27269648);
ALTER TABLE ONLY public.service ALTER COLUMN status SET (pg_attver=27269648);
ALTER TABLE ONLY public.service ALTER COLUMN "platformHostname" SET (pg_attver=27269648);
ALTER TABLE ONLY public.service ALTER COLUMN "cpuLimit" SET (pg_attver=27269648);
ALTER TABLE ONLY public.service ALTER COLUMN "memoryLimitMb" SET (pg_attver=27269648);
ALTER TABLE ONLY public.service ALTER COLUMN "createdAt" SET (pg_attver=27269648);
ALTER TABLE ONLY public.service ALTER COLUMN "updatedAt" SET (pg_attver=27269648);
ALTER TABLE ONLY public.service ALTER COLUMN "envRevision" SET (pg_attver=27449304);
ALTER TABLE ONLY public.service ALTER COLUMN "suspendedFromStatus" SET (pg_attver=27865392);
ALTER TABLE ONLY public.service ALTER COLUMN "organizationSuspended" SET (pg_attver=27873024);
ALTER TABLE ONLY public.service ALTER COLUMN "autoDeploy" SET (pg_attver=4261738800);
ALTER TABLE ONLY public.service ALTER COLUMN "lastAutoDeploySha" SET (pg_attver=4261785296);
ALTER TABLE ONLY public.service ALTER COLUMN "previewOfServiceId" SET (pg_attver=4669979736);
ALTER TABLE ONLY public.service ALTER COLUMN "previewExpiresAt" SET (pg_attver=4670002680);


--
-- Name: service_env_dependency; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.service_env_dependency (
    "serviceId" text NOT NULL,
    "dependsOnServiceId" text NOT NULL,
    CONSTRAINT service_env_dependency_not_self CHECK (("serviceId" <> "dependsOnServiceId"))
);
ALTER TABLE ONLY public.service_env_dependency ALTER COLUMN "serviceId" SET (pg_attver=4669829416);
ALTER TABLE ONLY public.service_env_dependency ALTER COLUMN "dependsOnServiceId" SET (pg_attver=4669829416);


--
-- Name: session; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.session (
    id text DEFAULT gen_random_uuid() NOT NULL,
    "expiresAt" timestamp with time zone NOT NULL,
    token text NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    "ipAddress" text,
    "userAgent" text,
    "userId" text NOT NULL,
    "activeOrganizationId" text
);
ALTER TABLE ONLY public.session ALTER COLUMN id SET (pg_attver=26972016);
ALTER TABLE ONLY public.session ALTER COLUMN "expiresAt" SET (pg_attver=26972016);
ALTER TABLE ONLY public.session ALTER COLUMN token SET (pg_attver=26972016);
ALTER TABLE ONLY public.session ALTER COLUMN "createdAt" SET (pg_attver=26972016);
ALTER TABLE ONLY public.session ALTER COLUMN "updatedAt" SET (pg_attver=26972016);
ALTER TABLE ONLY public.session ALTER COLUMN "ipAddress" SET (pg_attver=26972016);
ALTER TABLE ONLY public.session ALTER COLUMN "userAgent" SET (pg_attver=26972016);
ALTER TABLE ONLY public.session ALTER COLUMN "userId" SET (pg_attver=26972016);
ALTER TABLE ONLY public.session ALTER COLUMN "activeOrganizationId" SET (pg_attver=26972016);


--
-- Name: sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sessions (
    id character varying(255) NOT NULL,
    user_id text,
    ip_address character varying(45),
    user_agent text,
    payload text NOT NULL,
    last_activity timestamp(6) without time zone NOT NULL
);
ALTER TABLE ONLY public.sessions ALTER COLUMN id SET (pg_attver=8128281696);
ALTER TABLE ONLY public.sessions ALTER COLUMN user_id SET (pg_attver=8128281696);
ALTER TABLE ONLY public.sessions ALTER COLUMN ip_address SET (pg_attver=8128281696);
ALTER TABLE ONLY public.sessions ALTER COLUMN user_agent SET (pg_attver=8128281696);
ALTER TABLE ONLY public.sessions ALTER COLUMN payload SET (pg_attver=8128281696);
ALTER TABLE ONLY public.sessions ALTER COLUMN last_activity SET (pg_attver=8128281696);


--
-- Name: storage_bucket; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.storage_bucket (
    id text NOT NULL,
    "projectId" text NOT NULL,
    name text NOT NULL,
    "objectName" text NOT NULL,
    "accessKey" text NOT NULL,
    "encryptedSecretKey" text NOT NULL,
    public boolean DEFAULT false NOT NULL,
    "quotaMb" integer DEFAULT 1024 NOT NULL,
    status text DEFAULT 'provisioning'::text NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "storage_bucket_quotaMb_check" CHECK ((("quotaMb" > 0) AND ("quotaMb" <= 1024))),
    CONSTRAINT storage_bucket_status_check CHECK ((status = ANY (ARRAY['provisioning'::text, 'ready'::text, 'failed'::text])))
);
ALTER TABLE ONLY public.storage_bucket ALTER COLUMN id SET (pg_attver=1751706472);
ALTER TABLE ONLY public.storage_bucket ALTER COLUMN "projectId" SET (pg_attver=1751706472);
ALTER TABLE ONLY public.storage_bucket ALTER COLUMN name SET (pg_attver=1751706472);
ALTER TABLE ONLY public.storage_bucket ALTER COLUMN "objectName" SET (pg_attver=1751706472);
ALTER TABLE ONLY public.storage_bucket ALTER COLUMN "accessKey" SET (pg_attver=1751706472);
ALTER TABLE ONLY public.storage_bucket ALTER COLUMN "encryptedSecretKey" SET (pg_attver=1751706472);
ALTER TABLE ONLY public.storage_bucket ALTER COLUMN public SET (pg_attver=1751706472);
ALTER TABLE ONLY public.storage_bucket ALTER COLUMN "quotaMb" SET (pg_attver=1751706472);
ALTER TABLE ONLY public.storage_bucket ALTER COLUMN status SET (pg_attver=1751706472);
ALTER TABLE ONLY public.storage_bucket ALTER COLUMN "createdAt" SET (pg_attver=1751706472);
ALTER TABLE ONLY public.storage_bucket ALTER COLUMN "updatedAt" SET (pg_attver=1751706472);


--
-- Name: usage_snapshot; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.usage_snapshot (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "organizationId" text NOT NULL,
    "projectId" text,
    "serviceId" text,
    "databaseId" text,
    "cpuUsage" numeric(8,4) DEFAULT 0 NOT NULL,
    "memoryUsageMb" integer DEFAULT 0 NOT NULL,
    "volumeUsageMb" integer DEFAULT 0 NOT NULL,
    "databaseUsageMb" integer DEFAULT 0 NOT NULL,
    "capturedAt" timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE ONLY public.usage_snapshot ALTER COLUMN id SET (pg_attver=27633072);
ALTER TABLE ONLY public.usage_snapshot ALTER COLUMN "organizationId" SET (pg_attver=27633072);
ALTER TABLE ONLY public.usage_snapshot ALTER COLUMN "projectId" SET (pg_attver=27633072);
ALTER TABLE ONLY public.usage_snapshot ALTER COLUMN "serviceId" SET (pg_attver=27633072);
ALTER TABLE ONLY public.usage_snapshot ALTER COLUMN "databaseId" SET (pg_attver=27633072);
ALTER TABLE ONLY public.usage_snapshot ALTER COLUMN "cpuUsage" SET (pg_attver=27633072);
ALTER TABLE ONLY public.usage_snapshot ALTER COLUMN "memoryUsageMb" SET (pg_attver=27633072);
ALTER TABLE ONLY public.usage_snapshot ALTER COLUMN "volumeUsageMb" SET (pg_attver=27633072);
ALTER TABLE ONLY public.usage_snapshot ALTER COLUMN "databaseUsageMb" SET (pg_attver=27633072);
ALTER TABLE ONLY public.usage_snapshot ALTER COLUMN "capturedAt" SET (pg_attver=27633072);


--
-- Name: user; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."user" (
    id text DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    "emailVerified" boolean DEFAULT false NOT NULL,
    image text,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL,
    username text,
    "displayUsername" text,
    "platformAdmin" boolean DEFAULT false NOT NULL,
    password text,
    remember_token character varying(100)
);
ALTER TABLE ONLY public."user" ALTER COLUMN id SET (pg_attver=26931472);
ALTER TABLE ONLY public."user" ALTER COLUMN name SET (pg_attver=26931472);
ALTER TABLE ONLY public."user" ALTER COLUMN email SET (pg_attver=26931472);
ALTER TABLE ONLY public."user" ALTER COLUMN "emailVerified" SET (pg_attver=26931472);
ALTER TABLE ONLY public."user" ALTER COLUMN image SET (pg_attver=26931472);
ALTER TABLE ONLY public."user" ALTER COLUMN "createdAt" SET (pg_attver=26931472);
ALTER TABLE ONLY public."user" ALTER COLUMN "updatedAt" SET (pg_attver=26931472);
ALTER TABLE ONLY public."user" ALTER COLUMN username SET (pg_attver=26931472);
ALTER TABLE ONLY public."user" ALTER COLUMN "displayUsername" SET (pg_attver=26931472);
ALTER TABLE ONLY public."user" ALTER COLUMN "platformAdmin" SET (pg_attver=5141248752);
ALTER TABLE ONLY public."user" ALTER COLUMN password SET (pg_attver=8128420296);
ALTER TABLE ONLY public."user" ALTER COLUMN remember_token SET (pg_attver=8128452480);


--
-- Name: verification; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.verification (
    id text DEFAULT gen_random_uuid() NOT NULL,
    identifier text NOT NULL,
    value text NOT NULL,
    "expiresAt" timestamp with time zone NOT NULL,
    "createdAt" timestamp with time zone NOT NULL,
    "updatedAt" timestamp with time zone NOT NULL
);
ALTER TABLE ONLY public.verification ALTER COLUMN id SET (pg_attver=27028712);
ALTER TABLE ONLY public.verification ALTER COLUMN identifier SET (pg_attver=27028712);
ALTER TABLE ONLY public.verification ALTER COLUMN value SET (pg_attver=27028712);
ALTER TABLE ONLY public.verification ALTER COLUMN "expiresAt" SET (pg_attver=27028712);
ALTER TABLE ONLY public.verification ALTER COLUMN "createdAt" SET (pg_attver=27028712);
ALTER TABLE ONLY public.verification ALTER COLUMN "updatedAt" SET (pg_attver=27028712);


--
-- Name: volume; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.volume (
    id text NOT NULL,
    "serviceId" text NOT NULL,
    "dockerVolumeName" text NOT NULL,
    "mountPath" text NOT NULL,
    "sizeMb" integer DEFAULT 1024 NOT NULL,
    "createdAt" timestamp with time zone DEFAULT now() NOT NULL,
    "updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT "volume_sizeMb_check" CHECK ((("sizeMb" > 0) AND ("sizeMb" <= 1024)))
);
ALTER TABLE ONLY public.volume ALTER COLUMN id SET (pg_attver=27456424);
ALTER TABLE ONLY public.volume ALTER COLUMN "serviceId" SET (pg_attver=27456424);
ALTER TABLE ONLY public.volume ALTER COLUMN "dockerVolumeName" SET (pg_attver=27456424);
ALTER TABLE ONLY public.volume ALTER COLUMN "mountPath" SET (pg_attver=27456424);
ALTER TABLE ONLY public.volume ALTER COLUMN "sizeMb" SET (pg_attver=27456424);
ALTER TABLE ONLY public.volume ALTER COLUMN "createdAt" SET (pg_attver=27456424);
ALTER TABLE ONLY public.volume ALTER COLUMN "updatedAt" SET (pg_attver=27456424);


--
-- Name: audit_event id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_event ALTER COLUMN id SET DEFAULT nextval('public.audit_event_id_seq'::regclass);


--
-- Name: failed_jobs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.failed_jobs ALTER COLUMN id SET DEFAULT nextval('public.failed_jobs_id_seq'::regclass);


--
-- Name: jobs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.jobs ALTER COLUMN id SET DEFAULT nextval('public.jobs_id_seq'::regclass);


--
-- Name: migrations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.migrations ALTER COLUMN id SET DEFAULT nextval('public.migrations_id_seq'::regclass);


--
-- Name: abuse_report abuse_report_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.abuse_report
    ADD CONSTRAINT abuse_report_pkey PRIMARY KEY (id);


--
-- Name: abuse_report_rate_limit abuse_report_rate_limit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.abuse_report_rate_limit
    ADD CONSTRAINT abuse_report_rate_limit_pkey PRIMARY KEY ("ipHash", "windowStartedAt");


--
-- Name: account account_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account
    ADD CONSTRAINT account_pkey PRIMARY KEY (id);


--
-- Name: admin_assistant_conversation admin_assistant_conversation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_assistant_conversation
    ADD CONSTRAINT admin_assistant_conversation_pkey PRIMARY KEY (id);


--
-- Name: admin_assistant_message admin_assistant_message_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_assistant_message
    ADD CONSTRAINT admin_assistant_message_pkey PRIMARY KEY (id);


--
-- Name: admin_assistant_model_speed admin_assistant_model_speed_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_assistant_model_speed
    ADD CONSTRAINT admin_assistant_model_speed_pkey PRIMARY KEY (model);


--
-- Name: admin_assistant_usage admin_assistant_usage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_assistant_usage
    ADD CONSTRAINT admin_assistant_usage_pkey PRIMARY KEY ("adminUserId", day);


--
-- Name: admin_db_metric admin_db_metric_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_db_metric
    ADD CONSTRAINT admin_db_metric_pkey PRIMARY KEY (id);


--
-- Name: admin_incident_event admin_incident_event_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_incident_event
    ADD CONSTRAINT admin_incident_event_pkey PRIMARY KEY (id);


--
-- Name: admin_incident admin_incident_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_incident
    ADD CONSTRAINT admin_incident_pkey PRIMARY KEY (id);


--
-- Name: admin_redis_metric admin_redis_metric_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_redis_metric
    ADD CONSTRAINT admin_redis_metric_pkey PRIMARY KEY (id);


--
-- Name: assistant_provider assistant_provider_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.assistant_provider
    ADD CONSTRAINT assistant_provider_pkey PRIMARY KEY (id);


--
-- Name: audit_event audit_event_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_event
    ADD CONSTRAINT audit_event_pkey PRIMARY KEY (id);


--
-- Name: backup backup_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.backup
    ADD CONSTRAINT backup_pkey PRIMARY KEY (id);


--
-- Name: build_log build_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.build_log
    ADD CONSTRAINT build_log_pkey PRIMARY KEY ("deploymentId", sequence);


--
-- Name: cache_locks cache_locks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cache_locks
    ADD CONSTRAINT cache_locks_pkey PRIMARY KEY (key);


--
-- Name: cache cache_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cache
    ADD CONSTRAINT cache_pkey PRIMARY KEY (key);


--
-- Name: custom_domain custom_domain_hostname_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_domain
    ADD CONSTRAINT custom_domain_hostname_key UNIQUE (hostname);


--
-- Name: custom_domain custom_domain_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_domain
    ADD CONSTRAINT custom_domain_pkey PRIMARY KEY (id);


--
-- Name: custom_domain custom_domain_serviceId_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_domain
    ADD CONSTRAINT "custom_domain_serviceId_key" UNIQUE ("serviceId");


--
-- Name: database database_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.database
    ADD CONSTRAINT database_pkey PRIMARY KEY (id);


--
-- Name: database database_projectId_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.database
    ADD CONSTRAINT "database_projectId_key" UNIQUE ("projectId");


--
-- Name: database_proxy database_proxy_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.database_proxy
    ADD CONSTRAINT database_proxy_pkey PRIMARY KEY ("databaseId");


--
-- Name: database_proxy database_proxy_port_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.database_proxy
    ADD CONSTRAINT database_proxy_port_key UNIQUE (port);


--
-- Name: deployment deployment_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deployment
    ADD CONSTRAINT deployment_pkey PRIMARY KEY (id);


--
-- Name: email_outbox email_outbox_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_outbox
    ADD CONSTRAINT email_outbox_pkey PRIMARY KEY (id);


--
-- Name: email_provider email_provider_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_provider
    ADD CONSTRAINT email_provider_pkey PRIMARY KEY (provider);


--
-- Name: environment_variable environment_variable_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.environment_variable
    ADD CONSTRAINT environment_variable_pkey PRIMARY KEY (id);


--
-- Name: failed_jobs failed_jobs_job_id_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.failed_jobs
    ADD CONSTRAINT failed_jobs_job_id_unique UNIQUE (job_id);


--
-- Name: failed_jobs failed_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.failed_jobs
    ADD CONSTRAINT failed_jobs_pkey PRIMARY KEY (id);


--
-- Name: invitation invitation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invitation
    ADD CONSTRAINT invitation_pkey PRIMARY KEY (id);


--
-- Name: job_batch_jobs job_batch_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_batch_jobs
    ADD CONSTRAINT job_batch_jobs_pkey PRIMARY KEY (batch_id, job_id);


--
-- Name: job_batches job_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job_batches
    ADD CONSTRAINT job_batches_pkey PRIMARY KEY (id);


--
-- Name: job job_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.job
    ADD CONSTRAINT job_pkey PRIMARY KEY (id);


--
-- Name: jobs jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.jobs
    ADD CONSTRAINT jobs_pkey PRIMARY KEY (id);


--
-- Name: member member_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.member
    ADD CONSTRAINT member_pkey PRIMARY KEY (id);


--
-- Name: migrations migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.migrations
    ADD CONSTRAINT migrations_pkey PRIMARY KEY (id);


--
-- Name: node_host_metric node_host_metric_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.node_host_metric
    ADD CONSTRAINT node_host_metric_pkey PRIMARY KEY (id);


--
-- Name: node node_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.node
    ADD CONSTRAINT node_pkey PRIMARY KEY (id);


--
-- Name: oauth_provider_config oauth_provider_config_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.oauth_provider_config
    ADD CONSTRAINT oauth_provider_config_pkey PRIMARY KEY (provider);


--
-- Name: organization organization_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.organization
    ADD CONSTRAINT organization_pkey PRIMARY KEY (id);


--
-- Name: organization organization_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.organization
    ADD CONSTRAINT organization_slug_key UNIQUE (slug);


--
-- Name: platform_schema_migrations platform_schema_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_schema_migrations
    ADD CONSTRAINT platform_schema_migrations_pkey PRIMARY KEY (id);


--
-- Name: project project_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project
    ADD CONSTRAINT project_pkey PRIMARY KEY (id);


--
-- Name: restore restore_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.restore
    ADD CONSTRAINT restore_pkey PRIMARY KEY (id);


--
-- Name: scan_finding scan_finding_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scan_finding
    ADD CONSTRAINT scan_finding_pkey PRIMARY KEY (id);


--
-- Name: service_env_dependency service_env_dependency_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_env_dependency
    ADD CONSTRAINT service_env_dependency_pkey PRIMARY KEY ("serviceId", "dependsOnServiceId");


--
-- Name: service service_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service
    ADD CONSTRAINT service_pkey PRIMARY KEY (id);


--
-- Name: session session_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session
    ADD CONSTRAINT session_pkey PRIMARY KEY (id);


--
-- Name: session session_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session
    ADD CONSTRAINT session_token_key UNIQUE (token);


--
-- Name: sessions sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sessions
    ADD CONSTRAINT sessions_pkey PRIMARY KEY (id);


--
-- Name: storage_bucket storage_bucket_accessKey_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storage_bucket
    ADD CONSTRAINT "storage_bucket_accessKey_key" UNIQUE ("accessKey");


--
-- Name: storage_bucket storage_bucket_objectName_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storage_bucket
    ADD CONSTRAINT "storage_bucket_objectName_key" UNIQUE ("objectName");


--
-- Name: storage_bucket storage_bucket_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storage_bucket
    ADD CONSTRAINT storage_bucket_pkey PRIMARY KEY (id);


--
-- Name: storage_bucket storage_bucket_project_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storage_bucket
    ADD CONSTRAINT storage_bucket_project_name_key UNIQUE ("projectId", name);


--
-- Name: usage_snapshot usage_snapshot_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.usage_snapshot
    ADD CONSTRAINT usage_snapshot_pkey PRIMARY KEY (id);


--
-- Name: user user_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."user"
    ADD CONSTRAINT user_email_key UNIQUE (email);


--
-- Name: user user_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."user"
    ADD CONSTRAINT user_pkey PRIMARY KEY (id);


--
-- Name: user user_username_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."user"
    ADD CONSTRAINT user_username_key UNIQUE (username);


--
-- Name: verification verification_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.verification
    ADD CONSTRAINT verification_pkey PRIMARY KEY (id);


--
-- Name: volume volume_dockerVolumeName_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.volume
    ADD CONSTRAINT "volume_dockerVolumeName_key" UNIQUE ("dockerVolumeName");


--
-- Name: volume volume_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.volume
    ADD CONSTRAINT volume_pkey PRIMARY KEY (id);


--
-- Name: volume volume_serviceId_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.volume
    ADD CONSTRAINT "volume_serviceId_key" UNIQUE ("serviceId");


--
-- Name: cache_expiration_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cache_expiration_index ON public.cache USING btree (expiration);


--
-- Name: cache_locks_expiration_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX cache_locks_expiration_index ON public.cache_locks USING btree (expiration);


--
-- Name: database_username_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX database_username_key ON public.database USING btree (username);


--
-- Name: deployment_one_active_per_service; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX deployment_one_active_per_service ON public.deployment USING btree ("serviceId") WHERE (status = ANY (ARRAY['queued'::text, 'building'::text, 'deploying'::text]));


--
-- Name: email_outbox_claim_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX email_outbox_claim_idx ON public.email_outbox USING btree (status, "nextAttemptAt", "createdAt");


--
-- Name: email_outbox_recent_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX email_outbox_recent_idx ON public.email_outbox USING btree ("createdAt" DESC);


--
-- Name: environment_variable_service_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX environment_variable_service_key ON public.environment_variable USING btree ("serviceId", key);


--
-- Name: failed_jobs_connection_queue_failed_at_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX failed_jobs_connection_queue_failed_at_index ON public.failed_jobs USING btree (connection, queue, failed_at);


--
-- Name: idx_abuse_report_status_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_abuse_report_status_created ON public.abuse_report USING btree (status, "createdAt" DESC);


--
-- Name: idx_account_userId; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_account_userId" ON public.account USING btree ("userId");


--
-- Name: idx_admin_assistant_conversation_owner; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_admin_assistant_conversation_owner ON public.admin_assistant_conversation USING btree ("adminUserId", "updatedAt" DESC) WHERE ("archivedAt" IS NULL);


--
-- Name: idx_admin_assistant_message_conversation; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_admin_assistant_message_conversation ON public.admin_assistant_message USING btree ("conversationId", "createdAt");


--
-- Name: idx_admin_db_metric_captured; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_admin_db_metric_captured ON public.admin_db_metric USING btree ("capturedAt" DESC);


--
-- Name: idx_admin_incident_event_incident; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_admin_incident_event_incident ON public.admin_incident_event USING btree ("incidentId", "createdAt");


--
-- Name: idx_admin_incident_started; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_admin_incident_started ON public.admin_incident USING btree ("startedAt" DESC);


--
-- Name: idx_admin_redis_metric_captured; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_admin_redis_metric_captured ON public.admin_redis_metric USING btree ("capturedAt" DESC);


--
-- Name: idx_assistant_provider_active; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_assistant_provider_active ON public.assistant_provider USING btree (active) WHERE active;


--
-- Name: idx_audit_event_organization_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_event_organization_created ON public.audit_event USING btree ("organizationId", "createdAt" DESC);


--
-- Name: idx_backup_expires; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_backup_expires ON public.backup USING btree ("expiresAt");


--
-- Name: idx_backup_organization_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_backup_organization_created ON public.backup USING btree ("organizationId", "createdAt" DESC);


--
-- Name: idx_backup_target_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_backup_target_created ON public.backup USING btree ("targetType", "targetId", "createdAt" DESC);


--
-- Name: idx_custom_domain_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_custom_domain_status ON public.custom_domain USING btree (status);


--
-- Name: idx_deployment_service_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_deployment_service_created ON public.deployment USING btree ("serviceId", "createdAt" DESC);


--
-- Name: idx_invitation_email; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_invitation_email ON public.invitation USING btree (email);


--
-- Name: idx_invitation_organizationId; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_invitation_organizationId" ON public.invitation USING btree ("organizationId");


--
-- Name: idx_job_claimable; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_job_claimable ON public.job USING btree (status, "createdAt") WHERE (status = 'queued'::text);


--
-- Name: idx_member_organizationId; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_member_organizationId" ON public.member USING btree ("organizationId");


--
-- Name: idx_member_userId; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_member_userId" ON public.member USING btree ("userId");


--
-- Name: idx_node_host_metric_captured; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_node_host_metric_captured ON public.node_host_metric USING btree ("capturedAt");


--
-- Name: idx_node_host_metric_node_captured; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_node_host_metric_node_captured ON public.node_host_metric USING btree ("nodeId", "capturedAt" DESC);


--
-- Name: idx_project_organization_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_project_organization_created ON public.project USING btree ("organizationId", "createdAt");


--
-- Name: idx_restore_active_target; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_restore_active_target ON public.restore USING btree ("organizationId", "targetType", "targetId") WHERE (status = ANY (ARRAY['pending'::text, 'running'::text]));


--
-- Name: idx_restore_organization_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_restore_organization_created ON public.restore USING btree ("organizationId", "createdAt" DESC);


--
-- Name: idx_scan_finding_deployment; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_scan_finding_deployment ON public.scan_finding USING btree ("deploymentId", "createdAt" DESC);


--
-- Name: idx_scan_finding_urgent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_scan_finding_urgent ON public.scan_finding USING btree ("createdAt" DESC) WHERE urgent;


--
-- Name: idx_service_env_dependency_target; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_env_dependency_target ON public.service_env_dependency USING btree ("dependsOnServiceId");


--
-- Name: idx_service_preview_expiry; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_preview_expiry ON public.service USING btree ("previewExpiresAt") WHERE (("previewOfServiceId" IS NOT NULL) AND ("previewExpiresAt" IS NOT NULL));


--
-- Name: idx_service_preview_parent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_preview_parent ON public.service USING btree ("previewOfServiceId") WHERE ("previewOfServiceId" IS NOT NULL);


--
-- Name: idx_service_project_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_project_created ON public.service USING btree ("projectId", "createdAt");


--
-- Name: idx_session_userId; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "idx_session_userId" ON public.session USING btree ("userId");


--
-- Name: idx_usage_snapshot_captured; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_usage_snapshot_captured ON public.usage_snapshot USING btree ("capturedAt");


--
-- Name: idx_usage_snapshot_database_captured; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_usage_snapshot_database_captured ON public.usage_snapshot USING btree ("databaseId", "capturedAt" DESC);


--
-- Name: idx_usage_snapshot_organization_captured; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_usage_snapshot_organization_captured ON public.usage_snapshot USING btree ("organizationId", "capturedAt" DESC);


--
-- Name: idx_usage_snapshot_service_captured; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_usage_snapshot_service_captured ON public.usage_snapshot USING btree ("serviceId", "capturedAt" DESC);


--
-- Name: idx_verification_identifier; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_verification_identifier ON public.verification USING btree (identifier);


--
-- Name: jobs_queue_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX jobs_queue_id_index ON public.jobs USING btree (queue, id);


--
-- Name: jobs_queue_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX jobs_queue_index ON public.jobs USING btree (queue);


--
-- Name: member_organization_id_user_id_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX member_organization_id_user_id_key ON public.member USING btree ("organizationId", "userId");


--
-- Name: node_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX node_name_key ON public.node USING btree (name);


--
-- Name: project_organization_id_slug_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX project_organization_id_slug_key ON public.project USING btree ("organizationId", slug);


--
-- Name: service_platform_hostname_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX service_platform_hostname_key ON public.service USING btree ("platformHostname");


--
-- Name: sessions_last_activity_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sessions_last_activity_index ON public.sessions USING btree (last_activity);


--
-- Name: sessions_user_id_index; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sessions_user_id_index ON public.sessions USING btree (user_id);


--
-- Name: storage_bucket_project_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX storage_bucket_project_id_idx ON public.storage_bucket USING btree ("projectId");


--
-- Name: user platform_create_personal_organization; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_create_personal_organization AFTER INSERT ON public."user" FOR EACH ROW EXECUTE FUNCTION public.platform_create_personal_organization();


--
-- Name: member platform_prevent_last_owner_removal; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_prevent_last_owner_removal BEFORE DELETE OR UPDATE OF role ON public.member FOR EACH ROW EXECUTE FUNCTION public.platform_prevent_last_owner_removal();


--
-- Name: session platform_set_active_organization; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_set_active_organization BEFORE INSERT ON public.session FOR EACH ROW EXECUTE FUNCTION public.platform_set_active_organization();


--
-- Name: backup platform_touch_backup_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_touch_backup_updated_at BEFORE UPDATE ON public.backup FOR EACH ROW EXECUTE FUNCTION public.platform_touch_backup_updated_at();


--
-- Name: custom_domain platform_touch_custom_domain_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_touch_custom_domain_updated_at BEFORE UPDATE ON public.custom_domain FOR EACH ROW EXECUTE FUNCTION public.platform_touch_custom_domain_updated_at();


--
-- Name: database_proxy platform_touch_database_proxy_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_touch_database_proxy_updated_at BEFORE UPDATE ON public.database_proxy FOR EACH ROW EXECUTE FUNCTION public.platform_touch_database_proxy_updated_at();


--
-- Name: database platform_touch_database_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_touch_database_updated_at BEFORE UPDATE ON public.database FOR EACH ROW EXECUTE FUNCTION public.platform_touch_database_updated_at();


--
-- Name: email_outbox platform_touch_email_outbox_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_touch_email_outbox_updated_at BEFORE UPDATE ON public.email_outbox FOR EACH ROW EXECUTE FUNCTION public.platform_touch_email_outbox_updated_at();


--
-- Name: email_provider platform_touch_email_provider_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_touch_email_provider_updated_at BEFORE UPDATE ON public.email_provider FOR EACH ROW EXECUTE FUNCTION public.platform_touch_email_provider_updated_at();


--
-- Name: environment_variable platform_touch_environment_variable_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_touch_environment_variable_updated_at BEFORE UPDATE ON public.environment_variable FOR EACH ROW EXECUTE FUNCTION public.platform_touch_environment_variable_updated_at();


--
-- Name: job platform_touch_job_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_touch_job_updated_at BEFORE UPDATE ON public.job FOR EACH ROW EXECUTE FUNCTION public.platform_touch_job_updated_at();


--
-- Name: project platform_touch_project_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_touch_project_updated_at BEFORE UPDATE ON public.project FOR EACH ROW EXECUTE FUNCTION public.platform_touch_project_updated_at();


--
-- Name: restore platform_touch_restore_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_touch_restore_updated_at BEFORE UPDATE ON public.restore FOR EACH ROW EXECUTE FUNCTION public.platform_touch_restore_updated_at();


--
-- Name: service platform_touch_service_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_touch_service_updated_at BEFORE UPDATE ON public.service FOR EACH ROW EXECUTE FUNCTION public.platform_touch_service_updated_at();


--
-- Name: storage_bucket platform_touch_storage_bucket_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_touch_storage_bucket_updated_at BEFORE UPDATE ON public.storage_bucket FOR EACH ROW EXECUTE FUNCTION public.platform_touch_storage_bucket_updated_at();


--
-- Name: volume platform_touch_volume_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER platform_touch_volume_updated_at BEFORE UPDATE ON public.volume FOR EACH ROW EXECUTE FUNCTION public.platform_touch_volume_updated_at();


--
-- Name: account account_userId_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account
    ADD CONSTRAINT "account_userId_fk" FOREIGN KEY ("userId") REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: admin_assistant_message admin_assistant_message_conversationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_assistant_message
    ADD CONSTRAINT "admin_assistant_message_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES public.admin_assistant_conversation(id) ON DELETE CASCADE;


--
-- Name: admin_incident_event admin_incident_event_incidentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_incident_event
    ADD CONSTRAINT "admin_incident_event_incidentId_fkey" FOREIGN KEY ("incidentId") REFERENCES public.admin_incident(id) ON DELETE CASCADE;


--
-- Name: audit_event audit_event_actorUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_event
    ADD CONSTRAINT "audit_event_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES public."user"(id) ON DELETE RESTRICT;


--
-- Name: audit_event audit_event_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_event
    ADD CONSTRAINT "audit_event_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;


--
-- Name: audit_event audit_event_targetUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_event
    ADD CONSTRAINT "audit_event_targetUserId_fkey" FOREIGN KEY ("targetUserId") REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: backup backup_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.backup
    ADD CONSTRAINT "backup_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;


--
-- Name: backup backup_projectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.backup
    ADD CONSTRAINT "backup_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public.project(id) ON DELETE CASCADE;


--
-- Name: build_log build_log_deploymentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.build_log
    ADD CONSTRAINT "build_log_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES public.deployment(id) ON DELETE CASCADE;


--
-- Name: custom_domain custom_domain_serviceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.custom_domain
    ADD CONSTRAINT "custom_domain_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES public.service(id) ON DELETE CASCADE;


--
-- Name: database database_projectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.database
    ADD CONSTRAINT "database_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public.project(id) ON DELETE CASCADE;


--
-- Name: database_proxy database_proxy_databaseId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.database_proxy
    ADD CONSTRAINT "database_proxy_databaseId_fkey" FOREIGN KEY ("databaseId") REFERENCES public.database(id) ON DELETE CASCADE;


--
-- Name: deployment deployment_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deployment
    ADD CONSTRAINT "deployment_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: deployment deployment_serviceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.deployment
    ADD CONSTRAINT "deployment_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES public.service(id) ON DELETE CASCADE;


--
-- Name: environment_variable environment_variable_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.environment_variable
    ADD CONSTRAINT "environment_variable_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: environment_variable environment_variable_serviceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.environment_variable
    ADD CONSTRAINT "environment_variable_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES public.service(id) ON DELETE CASCADE;


--
-- Name: invitation invitation_inviterId_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invitation
    ADD CONSTRAINT "invitation_inviterId_fk" FOREIGN KEY ("inviterId") REFERENCES public."user"(id);


--
-- Name: invitation invitation_organizationId_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.invitation
    ADD CONSTRAINT "invitation_organizationId_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id);


--
-- Name: member member_organizationId_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.member
    ADD CONSTRAINT "member_organizationId_fk" FOREIGN KEY ("organizationId") REFERENCES public.organization(id);


--
-- Name: member member_userId_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.member
    ADD CONSTRAINT "member_userId_fk" FOREIGN KEY ("userId") REFERENCES public."user"(id);


--
-- Name: node_host_metric node_host_metric_nodeId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.node_host_metric
    ADD CONSTRAINT "node_host_metric_nodeId_fkey" FOREIGN KEY ("nodeId") REFERENCES public.node(id) ON DELETE CASCADE;


--
-- Name: project project_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.project
    ADD CONSTRAINT "project_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;


--
-- Name: restore restore_backupId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.restore
    ADD CONSTRAINT "restore_backupId_fkey" FOREIGN KEY ("backupId") REFERENCES public.backup(id) ON DELETE SET NULL;


--
-- Name: restore restore_createdBy_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.restore
    ADD CONSTRAINT "restore_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES public."user"(id) ON DELETE SET NULL;


--
-- Name: restore restore_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.restore
    ADD CONSTRAINT "restore_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;


--
-- Name: restore restore_projectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.restore
    ADD CONSTRAINT "restore_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public.project(id) ON DELETE CASCADE;


--
-- Name: scan_finding scan_finding_deploymentId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.scan_finding
    ADD CONSTRAINT "scan_finding_deploymentId_fkey" FOREIGN KEY ("deploymentId") REFERENCES public.deployment(id) ON DELETE CASCADE;


--
-- Name: service_env_dependency service_env_dependency_dependsOnServiceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_env_dependency
    ADD CONSTRAINT "service_env_dependency_dependsOnServiceId_fkey" FOREIGN KEY ("dependsOnServiceId") REFERENCES public.service(id) ON DELETE CASCADE;


--
-- Name: service_env_dependency service_env_dependency_serviceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_env_dependency
    ADD CONSTRAINT "service_env_dependency_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES public.service(id) ON DELETE CASCADE;


--
-- Name: service service_previewOfServiceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service
    ADD CONSTRAINT "service_previewOfServiceId_fkey" FOREIGN KEY ("previewOfServiceId") REFERENCES public.service(id) ON DELETE CASCADE;


--
-- Name: service service_projectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service
    ADD CONSTRAINT "service_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public.project(id) ON DELETE CASCADE;


--
-- Name: session session_userId_fk; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.session
    ADD CONSTRAINT "session_userId_fk" FOREIGN KEY ("userId") REFERENCES public."user"(id) ON DELETE CASCADE;


--
-- Name: storage_bucket storage_bucket_projectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.storage_bucket
    ADD CONSTRAINT "storage_bucket_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public.project(id) ON DELETE CASCADE;


--
-- Name: usage_snapshot usage_snapshot_databaseId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.usage_snapshot
    ADD CONSTRAINT "usage_snapshot_databaseId_fkey" FOREIGN KEY ("databaseId") REFERENCES public.database(id) ON DELETE CASCADE;


--
-- Name: usage_snapshot usage_snapshot_organizationId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.usage_snapshot
    ADD CONSTRAINT "usage_snapshot_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES public.organization(id) ON DELETE CASCADE;


--
-- Name: usage_snapshot usage_snapshot_projectId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.usage_snapshot
    ADD CONSTRAINT "usage_snapshot_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES public.project(id) ON DELETE CASCADE;


--
-- Name: usage_snapshot usage_snapshot_serviceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.usage_snapshot
    ADD CONSTRAINT "usage_snapshot_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES public.service(id) ON DELETE CASCADE;


--
-- Name: volume volume_serviceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.volume
    ADD CONSTRAINT "volume_serviceId_fkey" FOREIGN KEY ("serviceId") REFERENCES public.service(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--

\unrestrict DVtgaauj63egOWlay1ZXMhp40cHlgkC3vD5fs1gRveyp0icPYyeKHTgZ7eis3Vl

--
-- PostgreSQL database dump
--

\restrict qLJlISxYUb7OamUdnSghMmYi9YXMeiBVQxJoUUlUZJHdqE8UMGpLtx6gInEqEWI

-- Dumped from database version 16.16
-- Dumped by pg_dump version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Data for Name: migrations; Type: TABLE DATA; Schema: public; Owner: -
--

COPY public.migrations (id, migration, batch) FROM stdin;
1	0000_existing_schema_baseline	0
2	0001_01_01_000000_create_sessions_table	1
3	0001_01_01_000001_create_cache_table	1
4	0001_01_01_000002_create_jobs_table	1
5	0001_01_01_000003_add_auth_columns_to_users	1
6	0001_01_01_000004_seed_email_providers	1
7	0001_01_01_000005_index_jobs_queue_and_id	2
8	0001_01_01_000006_add_metric_and_job_indexes	3
\.


--
-- Name: migrations_id_seq; Type: SEQUENCE SET; Schema: public; Owner: -
--

SELECT pg_catalog.setval('public.migrations_id_seq', 8, true);


--
-- PostgreSQL database dump complete
--

\unrestrict qLJlISxYUb7OamUdnSghMmYi9YXMeiBVQxJoUUlUZJHdqE8UMGpLtx6gInEqEWI

