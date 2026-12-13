-- The schema as of 2026-12-12, in one file.
--
-- This replaces the 187 migrations written up to that day. A database that ran
-- them already counts this file as applied (it keeps the number of the last
-- one), so it only ever runs on an empty database. Do not edit it: a change to
-- the schema is a new migration file after this one.
--
-- Most of it is a schema dump (`supabase migration squash`), with two things
-- put right that a dump does not carry. Keys and indexes are listed in the
-- order the old migrations created them, not by name: a deleted row's cascades
-- run in the order its foreign keys were made, and a row is checked against a
-- table's unique indexes in the order those were made. And the end of the file
-- adds back what is not a definition: who may not touch which table and
-- function, the three Realtime policies, and the tool catalog's rows (without
-- one field no code reads; the next migration takes it off older databases).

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


CREATE EXTENSION IF NOT EXISTS "pg_cron" WITH SCHEMA "pg_catalog";


CREATE SCHEMA IF NOT EXISTS "feed_search";


ALTER SCHEMA "feed_search" OWNER TO "postgres";


CREATE EXTENSION IF NOT EXISTS "pg_net" WITH SCHEMA "extensions";


CREATE EXTENSION IF NOT EXISTS "pgroonga" WITH SCHEMA "feed_search";


CREATE SCHEMA IF NOT EXISTS "private";


ALTER SCHEMA "private" OWNER TO "postgres";


COMMENT ON SCHEMA "public" IS 'standard public schema';


CREATE EXTENSION IF NOT EXISTS "citext" WITH SCHEMA "public";


CREATE EXTENSION IF NOT EXISTS "pg_trgm" WITH SCHEMA "extensions";


CREATE OR REPLACE FUNCTION "private"."agent_turn_adopt"("p_turn" "uuid") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  update public.agent_turns set status = 'delivered', attempts = greatest(attempts, 1),
    delivered_at = coalesce(delivered_at, now()), claimed_until = null, next_attempt_at = null,
    last_error = null, updated_at = now()
  where id = p_turn and status = 'ready';
  update public.agent_turn_inputs set delivered_at = now() where turn_id = p_turn and delivered_at is null;
  return 'delivered';
end;
$$;


ALTER FUNCTION "private"."agent_turn_adopt"("p_turn" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."agent_turn_conversation_key"("p_surface" "text", "p_channel" "uuid", "p_project" "uuid", "p_anchor_kind" "text", "p_anchor_ref" "text", "p_ticket" "uuid", "p_client_conversation" "uuid") RETURNS "text"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $$
  select case p_surface
    when 'group' then 'group:' || p_channel::text
    when 'project' then case p_anchor_kind
      when 'topic' then 'topic:' || p_anchor_ref
      else 'artifact:' || p_project::text || ':' || p_anchor_kind || ':' || md5(p_anchor_ref)
    end
    when 'ticket' then 'ticket:' || p_ticket::text
    when 'client' then 'client:' || p_client_conversation::text
  end;
$$;


ALTER FUNCTION "private"."agent_turn_conversation_key"("p_surface" "text", "p_channel" "uuid", "p_project" "uuid", "p_anchor_kind" "text", "p_anchor_ref" "text", "p_ticket" "uuid", "p_client_conversation" "uuid") OWNER TO "postgres";

SET default_tablespace = '';

SET default_table_access_method = "heap";


CREATE TABLE IF NOT EXISTS "public"."agent_turns" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "surface" "text" DEFAULT 'group'::"text" NOT NULL,
    "channel_id" "uuid",
    "agent_id" "uuid" NOT NULL,
    "agent_slug" "text" NOT NULL,
    "trigger_message_id" "uuid" NOT NULL,
    "after_turn_id" "uuid",
    "status" "text" DEFAULT 'queued'::"text" NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "redeliveries" integer DEFAULT 0 NOT NULL,
    "claimed_until" timestamp with time zone,
    "next_attempt_at" timestamp with time zone,
    "lease_until" timestamp with time zone,
    "reply_message_id" "uuid",
    "last_error" "text",
    "requested_by" "uuid",
    "locale" "text",
    "delivered_at" timestamp with time zone,
    "first_frame_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "project_id" "uuid",
    "anchor_kind" "text",
    "anchor_ref" "text",
    "ticket_id" "uuid",
    "mention_depth" integer DEFAULT 0 NOT NULL,
    "client_conversation_id" "uuid",
    "conversation_key" "text" GENERATED ALWAYS AS ("private"."agent_turn_conversation_key"("surface", "channel_id", "project_id", "anchor_kind", "anchor_ref", "ticket_id", "client_conversation_id")) STORED,
    CONSTRAINT "agent_turns_client_ck" CHECK ((("surface" <> 'client'::"text") OR ("client_conversation_id" IS NOT NULL))),
    CONSTRAINT "agent_turns_group_ck" CHECK ((("surface" <> 'group'::"text") OR ("channel_id" IS NOT NULL))),
    CONSTRAINT "agent_turns_project_ck" CHECK ((("surface" <> 'project'::"text") OR (("project_id" IS NOT NULL) AND ("anchor_kind" = ANY (ARRAY['topic'::"text", 'table'::"text", 'page'::"text", 'app'::"text"])) AND ("anchor_ref" IS NOT NULL)))),
    CONSTRAINT "agent_turns_status_ck" CHECK (("status" = ANY (ARRAY['queued'::"text", 'ready'::"text", 'delivered'::"text", 'working'::"text", 'done'::"text", 'failed'::"text", 'cancelled'::"text"]))),
    CONSTRAINT "agent_turns_surface_ck" CHECK (("surface" = ANY (ARRAY['group'::"text", 'project'::"text", 'ticket'::"text", 'client'::"text"]))),
    CONSTRAINT "agent_turns_ticket_ck" CHECK ((("surface" <> 'ticket'::"text") OR ("ticket_id" IS NOT NULL)))
);


ALTER TABLE "public"."agent_turns" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."agent_turn_close_cards"("p_turn" "public"."agent_turns", "p_status" "text", "p_interrupted" boolean) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_card jsonb := case when p_interrupted then '{"interrupted": true}'::jsonb else '{}'::jsonb end;
begin
  if p_turn.surface = 'group' then
    update public.feed_messages set status = p_status,
      card = case when p_interrupted then coalesce(card, '{}'::jsonb) || v_card else card end
      where turn_id = p_turn.id and status = 'streaming';
  elsif p_turn.surface = 'project' then
    update public.project_comments set status = p_status,
      card = case when p_interrupted then coalesce(card, '{}'::jsonb) || v_card else card end
      where turn_id = p_turn.id and status = 'streaming';
  elsif p_turn.surface = 'ticket' then
    update public.task_comments set status = p_status,
      card = case when p_interrupted then coalesce(card, '{}'::jsonb) || v_card else card end
      where turn_id = p_turn.id and status = 'streaming';
  elsif p_turn.surface = 'client' then
    update public.client_messages set status = p_status, updated_at = now(),
      card = case when p_interrupted then coalesce(card, '{}'::jsonb) || v_card else card end
      where turn_id = p_turn.id and status = 'streaming';
  end if;
end;
$$;


ALTER FUNCTION "private"."agent_turn_close_cards"("p_turn" "public"."agent_turns", "p_status" "text", "p_interrupted" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."agent_turn_delivery_json"("p_turn" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select jsonb_build_object(
    'turn', private.agent_turn_json(t.id),
    'channel', (select jsonb_build_object('id', c.id, 'slug', c.slug, 'name', c.name, 'visibility', c.visibility)
      from public.feed_channels c where t.surface = 'group' and c.id = t.channel_id),
    'conversation', jsonb_build_object(
      'surface', t.surface, 'key', t.conversation_key, 'channel_id', t.channel_id, 'project_id', t.project_id,
      'anchor_kind', t.anchor_kind, 'anchor_ref', t.anchor_ref, 'ticket_id', t.ticket_id,
      'client_conversation_id', t.client_conversation_id),
    'inputs', coalesce((
      select jsonb_agg(p.payload order by i.position)
      from public.agent_turn_inputs i
      cross join lateral (select private.agent_turn_message(t.surface, i.message_id) as payload) p
      where i.turn_id = t.id and i.delivered_at is null and p.payload is not null
    ), '[]'::jsonb)
  )
  from public.agent_turns t
  where t.id = p_turn;
$$;


ALTER FUNCTION "private"."agent_turn_delivery_json"("p_turn" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."agent_turn_finish"("p_turn" "uuid", "p_status" "text", "p_error" "text", "p_failure_body" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_turn public.agent_turns;
  v_promoted uuid[] := '{}'::uuid[];
  v_carry public.agent_turns;
  v_first uuid;
  v_parent uuid;
  r record;
begin
  if p_status not in ('done', 'failed', 'cancelled') then raise exception 'invalid turn outcome'; end if;
  select * into v_turn from public.agent_turns where id = p_turn for update;
  if v_turn.id is null then raise exception 'turn not found'; end if;
  if v_turn.status in ('done', 'failed', 'cancelled') then
    return jsonb_build_object('status', v_turn.status, 'changed', false, 'promoted', '[]'::jsonb, 'carried', null);
  end if;

  update public.agent_turns set
    status = p_status, completed_at = now(), lease_until = null, claimed_until = null, next_attempt_at = null,
    last_error = case when p_status = 'done' then null else coalesce(p_error, last_error) end,
    updated_at = now()
  where id = p_turn;

  perform private.agent_turn_close_cards(v_turn, case when p_status = 'failed' then 'failed' else 'complete' end, false);

  if p_status = 'failed' and p_failure_body is not null and not private.agent_turn_has_messages(v_turn) then
    v_parent := (private.agent_turn_message(v_turn.surface, v_turn.trigger_message_id)->>'parent_id')::uuid;
    if v_turn.surface = 'group' then
      insert into public.feed_messages (tenant_id, channel_id, parent_id, agent_id, body, status, turn_id, card)
        values (v_turn.tenant_id, v_turn.channel_id, v_parent, v_turn.agent_id, p_failure_body, 'failed', p_turn,
          jsonb_build_object('state', 'failed', 'error', coalesce(p_error, '')));
    elsif v_turn.surface = 'project' then
      insert into public.project_comments
        (tenant_id, project_id, anchor_kind, anchor_ref, parent_id, agent_id, body, status, turn_id, card)
        values (v_turn.tenant_id, v_turn.project_id, v_turn.anchor_kind, v_turn.anchor_ref, v_parent, v_turn.agent_id,
          p_failure_body, 'failed', p_turn, jsonb_build_object('state', 'failed', 'error', coalesce(p_error, '')));
    elsif v_turn.surface = 'ticket' then
      insert into public.task_comments (tenant_id, ticket_id, parent_id, agent_id, body, status, turn_id, card)
        values (v_turn.tenant_id, v_turn.ticket_id, v_parent, v_turn.agent_id, p_failure_body, 'failed', p_turn,
          jsonb_build_object('state', 'failed', 'error', coalesce(p_error, '')));
    elsif v_turn.surface = 'client' then
      insert into public.client_messages (tenant_id, conversation_id, agent_id, body, status, turn_id, card)
        values (v_turn.tenant_id, v_turn.client_conversation_id, v_turn.agent_id, '', 'failed', p_turn,
          jsonb_build_object('state', 'failed', 'error', p_failure_body));
    end if;
  end if;

  perform private.agent_turn_note(p_turn);

  for r in
    update public.agent_turns set status = 'ready', updated_at = now()
      where after_turn_id = p_turn and status = 'queued'
      returning id
  loop
    v_promoted := v_promoted || r.id;
    perform private.agent_turn_note(r.id);
  end loop;

  if p_status = 'done' then
    select i.message_id into v_first from public.agent_turn_inputs i
      where i.turn_id = p_turn and i.delivered_at is null order by i.position limit 1;
    if v_first is not null then
      -- Follow-ups that came too late for the run are people's messages: a
      -- fresh mention, at depth 0.
      v_carry := private.agent_turn_insert(v_turn, v_first, null, 'ready',
        (private.agent_turn_message(v_turn.surface, v_first)->>'author_id')::uuid, 0);
      update public.agent_turn_inputs set turn_id = v_carry.id where turn_id = p_turn and delivered_at is null;
      perform private.agent_turn_note(v_carry.id);
    end if;
  end if;

  return jsonb_build_object('status', p_status, 'changed', true, 'promoted', to_jsonb(v_promoted), 'carried', v_carry.id);
end;
$$;


ALTER FUNCTION "private"."agent_turn_finish"("p_turn" "uuid", "p_status" "text", "p_error" "text", "p_failure_body" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."agent_turn_has_messages"("p_turn" "public"."agent_turns") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select case p_turn.surface
    when 'group' then exists (select 1 from public.feed_messages m where m.turn_id = p_turn.id)
    when 'project' then exists (select 1 from public.project_comments c where c.turn_id = p_turn.id)
    when 'ticket' then exists (select 1 from public.task_comments c where c.turn_id = p_turn.id)
    when 'client' then exists (select 1 from public.client_messages m where m.turn_id = p_turn.id)
    else false
  end;
$$;


ALTER FUNCTION "private"."agent_turn_has_messages"("p_turn" "public"."agent_turns") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."agent_turn_insert"("p_like" "public"."agent_turns", "p_trigger" "uuid", "p_after" "uuid", "p_status" "text", "p_requested_by" "uuid", "p_depth" integer) RETURNS "public"."agent_turns"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_turn public.agent_turns;
begin
  insert into public.agent_turns
    (tenant_id, surface, channel_id, project_id, anchor_kind, anchor_ref, ticket_id, client_conversation_id,
     agent_id, agent_slug, trigger_message_id, after_turn_id, status, requested_by, locale, mention_depth)
    values (p_like.tenant_id, p_like.surface, p_like.channel_id, p_like.project_id, p_like.anchor_kind, p_like.anchor_ref,
      p_like.ticket_id, p_like.client_conversation_id, p_like.agent_id, p_like.agent_slug, p_trigger, p_after, p_status,
      p_requested_by, p_like.locale, coalesce(p_depth, 0))
    returning * into v_turn;
  return v_turn;
end;
$$;


ALTER FUNCTION "private"."agent_turn_insert"("p_like" "public"."agent_turns", "p_trigger" "uuid", "p_after" "uuid", "p_status" "text", "p_requested_by" "uuid", "p_depth" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."agent_turn_json"("p_turn" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select jsonb_build_object(
    'id', t.id, 'tenant_id', t.tenant_id, 'surface', t.surface, 'conversation_key', t.conversation_key,
    'channel_id', t.channel_id, 'project_id', t.project_id, 'anchor_kind', t.anchor_kind,
    'anchor_ref', t.anchor_ref, 'ticket_id', t.ticket_id, 'client_conversation_id', t.client_conversation_id,
    'mention_depth', t.mention_depth,
    'agent_id', t.agent_id, 'agent_slug', t.agent_slug, 'status', t.status,
    'trigger_message_id', t.trigger_message_id, 'after_turn_id', t.after_turn_id,
    'attempts', t.attempts, 'redeliveries', t.redeliveries,
    'reply_message_id', t.reply_message_id, 'last_error', t.last_error,
    'requested_by', t.requested_by, 'locale', t.locale,
    'created_at', t.created_at, 'delivered_at', t.delivered_at,
    'first_frame_at', t.first_frame_at, 'completed_at', t.completed_at,
    -- The model the message that started the turn asked for. Null on every
    -- other surface, and when that message is gone (pruned after the turn ended).
    'model', case when t.surface = 'client'
      then (select m.model from public.client_messages m where m.id = t.trigger_message_id) end,
    'inputs', coalesce((
      select jsonb_agg(jsonb_build_object('message_id', i.message_id, 'delivered_at', i.delivered_at) order by i.position)
      from public.agent_turn_inputs i where i.turn_id = t.id
    ), '[]'::jsonb)
  )
  from public.agent_turns t where t.id = p_turn;
$$;


ALTER FUNCTION "private"."agent_turn_json"("p_turn" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."agent_turn_message"("p_surface" "text", "p_message" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select case p_surface
    when 'group' then (select private.feed_message_payload(m) from public.feed_messages m where m.id = p_message)
    when 'project' then (select private.project_comment_payload(c) from public.project_comments c where c.id = p_message)
    when 'ticket' then (select private.task_comment_payload(c) from public.task_comments c where c.id = p_message)
    when 'client' then (select private.client_message_payload(m) from public.client_messages m where m.id = p_message)
  end;
$$;


ALTER FUNCTION "private"."agent_turn_message"("p_surface" "text", "p_message" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."agent_turn_message_exists"("p_surface" "text", "p_message" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select case p_surface
    when 'group' then exists (select 1 from public.feed_messages m where m.id = p_message)
    when 'project' then exists (select 1 from public.project_comments c where c.id = p_message)
    when 'ticket' then exists (select 1 from public.task_comments c where c.id = p_message)
    when 'client' then exists (select 1 from public.client_messages m where m.id = p_message)
    else false
  end;
$$;


ALTER FUNCTION "private"."agent_turn_message_exists"("p_surface" "text", "p_message" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."agent_turn_note"("p_turn" "uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_turn public.agent_turns;
begin
  select * into v_turn from public.agent_turns t where t.id = p_turn;
  if v_turn.surface = 'group' and v_turn.channel_id is not null then
    perform private.feed_append_event(v_turn.tenant_id, v_turn.channel_id, 'turn.status', null, p_turn,
      private.agent_turn_json(p_turn));
  elsif v_turn.surface = 'project' and v_turn.project_id is not null then
    perform private.discussion_append_event('project:' || v_turn.project_id::text, v_turn.tenant_id, v_turn.project_id,
      null, 'turn.status', null, p_turn, private.agent_turn_json(p_turn));
  elsif v_turn.surface = 'ticket' and v_turn.ticket_id is not null then
    perform private.discussion_append_event('ticket:' || v_turn.ticket_id::text, v_turn.tenant_id, null,
      v_turn.ticket_id, 'turn.status', null, p_turn, private.agent_turn_json(p_turn));
  elsif v_turn.surface = 'client' and v_turn.client_conversation_id is not null
        and v_turn.status in ('done', 'failed', 'cancelled') then
    perform private.client_turn_ended_event(v_turn);
  end if;
end;
$$;


ALTER FUNCTION "private"."agent_turn_note"("p_turn" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."agent_turns_open"("p_like" "public"."agent_turns", "p_message" "uuid", "p_agents" "jsonb", "p_requested_by" "uuid", "p_depth" integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_key text := private.agent_turn_conversation_key(p_like.surface, p_like.channel_id, p_like.project_id,
    p_like.anchor_kind, p_like.anchor_ref, p_like.ticket_id, p_like.client_conversation_id);
  v_agent jsonb;
  v_like public.agent_turns := p_like;
  v_turn public.agent_turns;
  v_prev uuid;
  v_joined boolean;
  v_turns jsonb := '[]'::jsonb;
begin
  for v_agent in select value from jsonb_array_elements(coalesce(p_agents, '[]'::jsonb)) loop
    v_turn := null;
    v_joined := true;
    select * into v_turn from public.agent_turns t
      where t.conversation_key = v_key and t.agent_id = (v_agent->>'id')::uuid
        and t.status in ('queued', 'ready', 'delivered', 'working')
      for update;
    if v_turn.id is null then
      v_like.agent_id := (v_agent->>'id')::uuid;
      v_like.agent_slug := v_agent->>'slug';
      begin
        v_turn := private.agent_turn_insert(v_like, p_message, v_prev,
          case when v_prev is null then 'ready' else 'queued' end, p_requested_by, p_depth);
        v_joined := false;
      exception when unique_violation then
        select * into v_turn from public.agent_turns t
          where t.conversation_key = v_key and t.agent_id = (v_agent->>'id')::uuid
            and t.status in ('queued', 'ready', 'delivered', 'working')
          for update;
      end;
    end if;
    insert into public.agent_turn_inputs (turn_id, message_id, position)
      values (v_turn.id, p_message,
        coalesce((select max(i.position) + 1 from public.agent_turn_inputs i where i.turn_id = v_turn.id), 0))
      on conflict do nothing;
    perform private.agent_turn_note(v_turn.id);
    v_turns := v_turns || jsonb_build_array(private.agent_turn_json(v_turn.id) || jsonb_build_object('joined', v_joined));
    v_prev := v_turn.id;
  end loop;
  return v_turns;
end;
$$;


ALTER FUNCTION "private"."agent_turns_open"("p_like" "public"."agent_turns", "p_message" "uuid", "p_agents" "jsonb", "p_requested_by" "uuid", "p_depth" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."api_client_computers_status"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    SET "search_path" TO ''
    AS $$
begin
  -- Its agent computer was deleted from under a working link.
  if NEW.tenant_id is null and OLD.tenant_id is not null and NEW.status = 'ready' then
    NEW.status := 'deleted';
  end if;
  if NEW.status is distinct from OLD.status then NEW.status_changed_at := now(); end if;
  return NEW;
end;
$$;


ALTER FUNCTION "private"."api_client_computers_status"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."bump_feed_activity"("p_tenant" "uuid", "p_channel" "uuid", "p_user" "uuid" DEFAULT NULL::"uuid") RETURNS "void"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  insert into public.feed_activity (tenant_id, user_id)
  select p_tenant, tm.user_id from public.tenant_members tm
  where tm.tenant_id = p_tenant and (
    tm.user_id = p_user or exists (
      select 1 from public.feed_channels c where c.id = p_channel and c.tenant_id = p_tenant
      and (c.visibility = 'public' or exists (
        select 1 from public.feed_channel_members m where m.channel_id = c.id
        and m.tenant_id = c.tenant_id and m.member_kind = 'user' and m.user_id = tm.user_id
      ))
    )
  )
  on conflict (tenant_id, user_id) do update set revision = public.feed_activity.revision + 1;
$$;


ALTER FUNCTION "private"."bump_feed_activity"("p_tenant" "uuid", "p_channel" "uuid", "p_user" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."can_access_feed_channel"("p_tenant_id" "uuid", "p_channel_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'auth'
    AS $$
  select auth.uid() is not null and public.is_tenant_member(p_tenant_id) and exists (
    select 1 from public.feed_channels c where c.tenant_id = p_tenant_id and c.id = p_channel_id
      and case when c.onboarding_owner_user_id is not null then c.onboarding_owner_user_id = auth.uid()
      else c.visibility = 'public' or exists (select 1 from public.feed_channel_members m
        where m.tenant_id = c.tenant_id and m.channel_id = c.id and m.member_kind = 'user' and m.user_id = auth.uid()) end
  );
$$;


ALTER FUNCTION "private"."can_access_feed_channel"("p_tenant_id" "uuid", "p_channel_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."can_access_onboarding_project"("p_tenant_id" "uuid", "p_project_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'auth'
    AS $$
  select auth.uid() is not null and not exists (select 1 from public.member_onboardings o where o.tenant_id = p_tenant_id and o.project_id = p_project_id and o.user_id <> auth.uid());
$$;


ALTER FUNCTION "private"."can_access_onboarding_project"("p_tenant_id" "uuid", "p_project_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."can_access_project"("p_tenant_id" "uuid", "p_project_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'auth'
    AS $$
  select auth.uid() is not null and public.is_tenant_member(p_tenant_id) and exists (
    select 1 from public.task_projects p where p.tenant_id = p_tenant_id and p.id = p_project_id
      and case when exists (select 1 from public.member_onboardings o where o.tenant_id = p.tenant_id and o.project_id = p.id)
      then exists (select 1 from public.member_onboardings o where o.tenant_id = p.tenant_id and o.project_id = p.id and o.user_id = auth.uid())
      else public.is_tenant_admin(p.tenant_id) or exists (select 1 from public.project_members m
        where m.tenant_id = p.tenant_id and m.project_id = p.id and m.member_kind = 'user' and m.user_id = auth.uid()) end
  );
$$;


ALTER FUNCTION "private"."can_access_project"("p_tenant_id" "uuid", "p_project_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."can_access_task_ticket"("p_tenant_id" "uuid", "p_ticket_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'auth'
    AS $$
  select auth.uid() is not null
    and public.is_tenant_member(p_tenant_id)
    and exists (
      select 1
      from public.task_tickets tt
      where tt.tenant_id = p_tenant_id
        and tt.id = p_ticket_id
        and (
          tt.created_by = auth.uid()
          or tt.assignee_user_id = auth.uid()
          or exists (
            select 1
            from public.task_ticket_assignees tta
            where tta.tenant_id = tt.tenant_id
              and tta.ticket_id = tt.id
              and tta.assignee_type = 'user'
              and tta.user_id = auth.uid()
          )
        )
    );
$$;


ALTER FUNCTION "private"."can_access_task_ticket"("p_tenant_id" "uuid", "p_ticket_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."can_delete_task_ticket"("p_tenant_id" "uuid", "p_ticket_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'auth'
    AS $$
  select auth.uid() is not null
    and public.is_tenant_member(p_tenant_id)
    and exists (
      select 1
      from public.task_tickets tt
      where tt.tenant_id = p_tenant_id
        and tt.id = p_ticket_id
        and (
          tt.created_by = auth.uid()
        )
    );
$$;


ALTER FUNCTION "private"."can_delete_task_ticket"("p_tenant_id" "uuid", "p_ticket_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."can_read_chat_topic"("p_topic" "text") RETURNS boolean
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare v_session uuid; v_tenant uuid;
begin
  if p_topic is null or p_topic !~ '^chat:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  v_session := substr(p_topic, 6)::uuid;
  select s.tenant_id into v_tenant from public.chat_sessions s where s.id = v_session;
  if v_tenant is null then
    return false;
  end if;
  return private.can_read_personal_chat(v_tenant, v_session);
end;
$_$;


ALTER FUNCTION "private"."can_read_chat_topic"("p_topic" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."can_read_discussion_events"("p_tenant" "uuid", "p_project" "uuid", "p_ticket" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select case
    when p_project is not null then private.can_access_project(p_tenant, p_project)
    when p_ticket is not null then private.can_access_task_ticket(p_tenant, p_ticket)
    else false
  end;
$$;


ALTER FUNCTION "private"."can_read_discussion_events"("p_tenant" "uuid", "p_project" "uuid", "p_ticket" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."can_read_discussion_topic"("p_topic" "text") RETURNS boolean
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare v_id uuid; v_tenant uuid;
begin
  if p_topic is null or p_topic !~ '^(project|ticket):[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  v_id := split_part(p_topic, ':', 2)::uuid;
  if p_topic like 'project:%' then
    select p.tenant_id into v_tenant from public.task_projects p where p.id = v_id;
    return v_tenant is not null and private.can_access_project(v_tenant, v_id);
  end if;
  select t.tenant_id into v_tenant from public.task_tickets t where t.id = v_id;
  return v_tenant is not null and private.can_access_task_ticket(v_tenant, v_id);
end;
$_$;


ALTER FUNCTION "private"."can_read_discussion_topic"("p_topic" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."can_read_drive_object"("p_tenant_id" "uuid", "p_object_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  with recursive ancestors as (
    select d.id, d.parent_id, d.owner_user_id, d.onboarding_id, d.trashed_at,
           array[d.id] as visited
    from public.drive_objects d where d.tenant_id = p_tenant_id and d.id = p_object_id
    union all
    select d.id, d.parent_id, d.owner_user_id, d.onboarding_id, d.trashed_at,
           a.visited || d.id
    from public.drive_objects d join ancestors a on d.id = a.parent_id
    where d.tenant_id = p_tenant_id and not d.id = any(a.visited)
      and cardinality(a.visited) < 64
  )
  select auth.uid() is not null and public.is_tenant_member(p_tenant_id) and exists (
    select 1 from ancestors target where target.id = p_object_id and (
      target.owner_user_id = auth.uid() or (
        target.onboarding_id is null and target.trashed_at is null and exists (
          select 1 from ancestors a
          join public.drive_folder_shares s on s.object_id = a.id and s.user_id = auth.uid()
          join public.drive_objects folder on folder.id = a.id
          where folder.kind = 'folder' and a.trashed_at is null
        )
      )
    )
  );
$$;


ALTER FUNCTION "private"."can_read_drive_object"("p_tenant_id" "uuid", "p_object_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."can_read_feed_group_topic"("p_topic" "text") RETURNS boolean
    LANGUAGE "plpgsql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $_$
declare v_channel uuid; v_tenant uuid;
begin
  if p_topic is null or p_topic !~ '^group:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  v_channel := substr(p_topic, 7)::uuid;
  select c.tenant_id into v_tenant from public.feed_channels c where c.id = v_channel;
  if v_tenant is null then return false; end if;
  return private.can_access_feed_channel(v_tenant, v_channel);
end;
$_$;


ALTER FUNCTION "private"."can_read_feed_group_topic"("p_topic" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."can_read_personal_chat"("p_tenant_id" "uuid", "p_session_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select auth.uid() is not null and public.is_tenant_member(p_tenant_id) and exists (
    select 1 from public.chat_sessions s where s.tenant_id = p_tenant_id and s.id = p_session_id
      and (s.user_id = auth.uid() or exists (
        select 1 from public.chat_session_shares g where g.session_id = s.id and g.user_id = auth.uid()
      ))
  );
$$;


ALTER FUNCTION "private"."can_read_personal_chat"("p_tenant_id" "uuid", "p_session_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."chat_runs_broadcast"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if NEW.session_id is null then
    return null;
  end if;
  if TG_OP = 'UPDATE'
     and OLD.status is not distinct from NEW.status
     and OLD.runtime_run_id is not distinct from NEW.runtime_run_id then
    return null;
  end if;
  begin
    perform realtime.send(
      jsonb_build_object('run_id', NEW.id, 'status', NEW.status),
      'run', 'chat:' || NEW.session_id::text, true);
  exception when others then
    null;
  end;
  return null;
end;
$$;


ALTER FUNCTION "private"."chat_runs_broadcast"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."client_append_event"("p_conversation" "uuid", "p_type" "text", "p_turn" "uuid", "p_message" "uuid") RETURNS bigint
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_conversation public.client_conversations;
  v_client uuid;
  v_payload jsonb;
  v_event uuid;
begin
  update public.client_conversations set last_seq = last_seq + 1, updated_at = now()
    where id = p_conversation returning * into v_conversation;
  if v_conversation.id is null then return null; end if;
  select c.client_id into v_client from public.api_client_computers c where c.id = v_conversation.client_computer_id;
  if v_client is null then return null; end if;

  v_payload := jsonb_build_object(
    'turn', private.agent_turn_json(p_turn),
    'message', (
      select private.client_message_payload(m) - 'recent' from public.client_messages m where m.id = p_message
    )
  );
  if p_type in ('turn.completed', 'turn.failed', 'turn.cancelled') then
    v_payload := v_payload || jsonb_build_object('usage', private.client_turn_usage_json(p_turn));
  end if;

  if p_type = 'turn.updated' and p_message is not null then
    update public.client_events e set id = gen_random_uuid(), seq = v_conversation.last_seq, payload = v_payload,
      created_at = now(), claimed_until = null
      where e.id = (
        select x.id from public.client_events x
        where x.conversation_id = p_conversation and x.message_id = p_message and x.type = 'turn.updated'
          and x.delivered_at is null and x.gave_up_at is null
          and coalesce(x.claimed_until, '-infinity'::timestamptz) < now()
        order by x.seq desc limit 1
        for update skip locked
      )
      returning e.id into v_event;
    if v_event is not null then return v_conversation.last_seq; end if;
  end if;

  insert into public.client_events
    (client_id, client_computer_id, tenant_id, conversation_id, seq, type, turn_id, message_id, payload)
    values (v_client, v_conversation.client_computer_id, v_conversation.tenant_id, p_conversation,
      v_conversation.last_seq, p_type, p_turn, p_message, v_payload);
  return v_conversation.last_seq;
end;
$$;


ALTER FUNCTION "private"."client_append_event"("p_conversation" "uuid", "p_type" "text", "p_turn" "uuid", "p_message" "uuid") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."client_messages" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "conversation_id" "uuid" NOT NULL,
    "external_id" "text",
    "author_external_id" "text",
    "author_name" "text",
    "agent_id" "uuid",
    "body" "text" DEFAULT ''::"text" NOT NULL,
    "recent" "jsonb",
    "attachments" "jsonb",
    "sent_at" timestamp with time zone,
    "status" "text" DEFAULT 'complete'::"text" NOT NULL,
    "card" "jsonb",
    "turn_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "model" "text",
    CONSTRAINT "client_messages_status_ck" CHECK (("status" = ANY (ARRAY['streaming'::"text", 'complete'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."client_messages" OWNER TO "postgres";


COMMENT ON COLUMN "public"."client_messages"."model" IS 'The model this message asked its replies to run on, an id from the price list. Null: each agent''s own.';


CREATE OR REPLACE FUNCTION "private"."client_message_payload"("m" "public"."client_messages") RETURNS "jsonb"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $$
  select jsonb_build_object(
    'id', m.id, 'conversation_id', m.conversation_id, 'parent_id', null::uuid, 'author_id', null::uuid,
    'external_id', m.external_id, 'author_external_id', m.author_external_id, 'author_name', m.author_name,
    'agent_id', m.agent_id, 'body', m.body, 'recent', m.recent, 'attachments', m.attachments,
    'status', m.status, 'card', m.card,
    'turn_id', m.turn_id, 'seq', null::bigint, 'reactions', '{}'::jsonb,
    'created_at', coalesce(m.sent_at, m.created_at), 'updated_at', m.updated_at
  );
$$;


ALTER FUNCTION "private"."client_message_payload"("m" "public"."client_messages") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."client_messages_event"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_type text := 'turn.updated';
begin
  if NEW.agent_id is null or NEW.turn_id is null then return NEW; end if;
  if TG_OP = 'INSERT' and NEW.status = 'failed' then return NEW; end if;
  if TG_OP = 'UPDATE' and NEW.body is not distinct from OLD.body and NEW.card is not distinct from OLD.card
     and NEW.status is not distinct from OLD.status then
    return NEW;
  end if;
  if TG_OP = 'INSERT' and not exists (
    select 1 from public.client_messages m
    where m.turn_id = NEW.turn_id and m.agent_id is not null and m.id <> NEW.id
  ) then
    v_type := 'turn.started';
  end if;
  perform private.client_append_event(NEW.conversation_id, v_type, NEW.turn_id, NEW.id);
  return NEW;
end;
$$;


ALTER FUNCTION "private"."client_messages_event"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."client_turn_ended_event"("p_turn" "public"."agent_turns") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_message uuid;
begin
  select m.id into v_message from public.client_messages m
    where m.turn_id = p_turn.id and m.agent_id is not null
    order by (m.id = p_turn.reply_message_id) desc, m.created_at desc, m.id desc
    limit 1;
  perform private.client_append_event(p_turn.client_conversation_id,
    case p_turn.status when 'done' then 'turn.completed' when 'failed' then 'turn.failed' else 'turn.cancelled' end,
    p_turn.id, v_message);
end;
$$;


ALTER FUNCTION "private"."client_turn_ended_event"("p_turn" "public"."agent_turns") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."client_turn_usage_json"("p_turn" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select jsonb_agg(jsonb_build_object(
      'provider', u.provider, 'model', u.model, 'model_calls', u.model_calls,
      'input_tokens', u.input_tokens, 'cached_input_tokens', u.cached_input_tokens,
      'cache_write_tokens', u.cache_write_tokens, 'output_tokens', u.output_tokens,
      'reasoning_tokens', u.reasoning_tokens, 'cost_usd', u.cost_usd
    ) order by u.provider, u.model)
  from public.client_turn_usage u
  where u.turn_id = p_turn;
$$;


ALTER FUNCTION "private"."client_turn_usage_json"("p_turn" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."discussion_append_event"("p_stream" "text", "p_tenant" "uuid", "p_project" "uuid", "p_ticket" "uuid", "p_type" "text", "p_message" "uuid", "p_turn" "uuid", "p_payload" "jsonb") RETURNS bigint
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_seq bigint;
begin
  v_seq := private.discussion_next_seq(p_stream, p_tenant, p_project, p_ticket);
  insert into public.discussion_events (stream, seq, tenant_id, project_id, ticket_id, type, message_id, turn_id, payload)
    values (p_stream, v_seq, p_tenant, p_project, p_ticket, p_type, p_message, p_turn, coalesce(p_payload, '{}'::jsonb));
  return v_seq;
end;
$$;


ALTER FUNCTION "private"."discussion_append_event"("p_stream" "text", "p_tenant" "uuid", "p_project" "uuid", "p_ticket" "uuid", "p_type" "text", "p_message" "uuid", "p_turn" "uuid", "p_payload" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."discussion_events_broadcast"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  begin
    perform realtime.send(
      jsonb_build_object('seq', NEW.seq, 'type', NEW.type, 'message_id', NEW.message_id,
        'turn_id', NEW.turn_id, 'payload', NEW.payload),
      NEW.type, NEW.stream, true);
  exception when others then
    null;
  end;
  return null;
end;
$$;


ALTER FUNCTION "private"."discussion_events_broadcast"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."discussion_next_seq"("p_stream" "text", "p_tenant" "uuid", "p_project" "uuid", "p_ticket" "uuid") RETURNS bigint
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_seq bigint;
begin
  insert into public.discussion_event_seqs as s (stream, tenant_id, project_id, ticket_id, last_seq)
    values (p_stream, p_tenant, p_project, p_ticket, 1)
    on conflict (stream) do update set last_seq = s.last_seq + 1
    returning s.last_seq into v_seq;
  return v_seq;
end;
$$;


ALTER FUNCTION "private"."discussion_next_seq"("p_stream" "text", "p_tenant" "uuid", "p_project" "uuid", "p_ticket" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."feed_activity_changed"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare r record; channel uuid; affected_user uuid;
begin
  if TG_OP = 'DELETE' then r := OLD; else r := NEW; end if;
  if TG_TABLE_NAME = 'feed_channels' then
    -- Message changes already signal readers; avoid duplicate touch events.
    if TG_OP = 'UPDATE' and OLD.name = NEW.name and OLD.purpose is not distinct from NEW.purpose
      and OLD.archived_at is not distinct from NEW.archived_at then return NEW; end if;
    channel := r.id;
  else channel := r.channel_id;
  end if;
  if TG_TABLE_NAME = 'feed_channel_members' then affected_user := r.user_id; end if;
  perform private.bump_feed_activity(r.tenant_id, channel, affected_user);
  if TG_OP = 'DELETE' then return OLD; else return NEW; end if;
end;
$$;


ALTER FUNCTION "private"."feed_activity_changed"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."feed_append_event"("p_tenant" "uuid", "p_channel" "uuid", "p_type" "text", "p_message" "uuid", "p_turn" "uuid", "p_payload" "jsonb") RETURNS bigint
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_seq bigint;
begin
  v_seq := private.feed_next_seq(p_channel);
  insert into public.feed_events (channel_id, seq, tenant_id, type, message_id, turn_id, payload)
    values (p_channel, v_seq, p_tenant, p_type, p_message, p_turn, coalesce(p_payload, '{}'::jsonb));
  return v_seq;
end;
$$;


ALTER FUNCTION "private"."feed_append_event"("p_tenant" "uuid", "p_channel" "uuid", "p_type" "text", "p_message" "uuid", "p_turn" "uuid", "p_payload" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."feed_events_broadcast"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  begin
    perform realtime.send(
      jsonb_build_object('seq', NEW.seq, 'type', NEW.type, 'message_id', NEW.message_id,
        'turn_id', NEW.turn_id, 'payload', NEW.payload),
      NEW.type, 'group:' || NEW.channel_id::text, true);
  exception when others then
    null;
  end;
  return null;
end;
$$;


ALTER FUNCTION "private"."feed_events_broadcast"() OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."feed_messages" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "channel_id" "uuid" NOT NULL,
    "parent_id" "uuid",
    "author_id" "uuid",
    "agent_id" "uuid",
    "body" "text" NOT NULL,
    "reactions" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "resource_refs" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "onboarding_key" "text",
    "status" "text" DEFAULT 'complete'::"text" NOT NULL,
    "card" "jsonb",
    "turn_id" "uuid",
    "seq" bigint,
    CONSTRAINT "feed_messages_resource_refs_array_ck" CHECK (("jsonb_typeof"("resource_refs") = 'array'::"text")),
    CONSTRAINT "feed_messages_status_ck" CHECK (("status" = ANY (ARRAY['streaming'::"text", 'complete'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."feed_messages" OWNER TO "postgres";


COMMENT ON COLUMN "public"."feed_messages"."status" IS 'streaming while an agent''s live card is still being written; complete or failed once its turn ends.';


COMMENT ON COLUMN "public"."feed_messages"."card" IS 'The live-card view of an agent reply (steps, status, buttons).';


COMMENT ON COLUMN "public"."feed_messages"."seq" IS 'The group event sequence number of this message''s latest change.';


CREATE OR REPLACE FUNCTION "private"."feed_message_payload"("m" "public"."feed_messages") RETURNS "jsonb"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $$
  select jsonb_build_object(
    'id', m.id, 'channel_id', m.channel_id, 'parent_id', m.parent_id,
    'author_id', m.author_id, 'agent_id', m.agent_id, 'body', m.body,
    'status', m.status, 'card', m.card, 'turn_id', m.turn_id, 'seq', m.seq,
    'reactions', m.reactions, 'resource_refs', m.resource_refs,
    'created_at', m.created_at, 'updated_at', m.updated_at
  );
$$;


ALTER FUNCTION "private"."feed_message_payload"("m" "public"."feed_messages") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."feed_messages_event"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if TG_OP = 'DELETE' then
    -- A cascade from a deleted group or tenant finds no parent here and
    -- records nothing (an event row would fail its foreign keys).
    if private.feed_turns_enabled(OLD.channel_id)
       and exists (select 1 from public.tenants t where t.id = OLD.tenant_id) then
      perform private.feed_append_event(OLD.tenant_id, OLD.channel_id, 'message.deleted', OLD.id, OLD.turn_id,
        jsonb_build_object('id', OLD.id, 'parent_id', OLD.parent_id));
    end if;
    return OLD;
  end if;
  if NEW.seq is not null and private.feed_turns_enabled(NEW.channel_id) then
    insert into public.feed_events (channel_id, seq, tenant_id, type, message_id, turn_id, payload)
      values (NEW.channel_id, NEW.seq, NEW.tenant_id,
        case when TG_OP = 'INSERT' then 'message.created' else 'message.updated' end,
        NEW.id, NEW.turn_id, private.feed_message_payload(NEW));
  end if;
  return NEW;
end;
$$;


ALTER FUNCTION "private"."feed_messages_event"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."feed_messages_seq"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if private.feed_turns_enabled(NEW.channel_id) then
    NEW.seq := private.feed_next_seq(NEW.channel_id);
  end if;
  return NEW;
end;
$$;


ALTER FUNCTION "private"."feed_messages_seq"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."feed_next_seq"("p_channel" "uuid") RETURNS bigint
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_seq bigint;
begin
  insert into public.feed_channel_seqs as s (channel_id, last_seq) values (p_channel, 1)
    on conflict (channel_id) do update set last_seq = s.last_seq + 1
    returning s.last_seq into v_seq;
  return v_seq;
end;
$$;


ALTER FUNCTION "private"."feed_next_seq"("p_channel" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."feed_turns_enabled"("p_channel" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select coalesce((select c.agent_engine = 'turns' from public.feed_channels c where c.id = p_channel), false);
$$;


ALTER FUNCTION "private"."feed_turns_enabled"("p_channel" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."guard_group_audience"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'auth'
    AS $$
declare c public.feed_channels%rowtype; o public.member_onboardings%rowtype; target uuid;
begin
  if TG_OP = 'UPDATE' and (new.tenant_id, new.channel_id, new.member_kind, new.user_id, new.agent_slug)
    is distinct from (old.tenant_id, old.channel_id, old.member_kind, old.user_id, old.agent_slug) then
    raise exception 'Remove and add a group member instead of reassigning its identity';
  end if;
  target := case when TG_OP = 'DELETE' then old.channel_id else new.channel_id end;
  select * into c from public.feed_channels where id = target for update;
  if not found then return coalesce(new, old); end if; -- parent cascade
  if c.onboarding_owner_user_id is not null then
    select * into o from public.member_onboardings where tenant_id = c.tenant_id and channel_id = c.id;
    if TG_OP = 'DELETE' then
      if exists (select 1 from public.tenant_members where tenant_id = c.tenant_id and user_id = c.onboarding_owner_user_id) then
        raise exception 'The personal onboarding group has a fixed membership';
      end if;
      return old;
    end if;
    if new.tenant_id <> c.tenant_id or ((new.member_kind = 'user' and new.user_id = o.user_id and new.role = 'manager')
      or (new.member_kind = 'agent' and new.agent_slug in (o.agent_manager_slug, o.project_manager_slug) and new.role = 'member')) is not true then
      raise exception 'The personal onboarding group has a fixed membership';
    end if;
    if TG_OP = 'UPDATE' and (new.channel_id, new.member_kind, new.user_id, new.agent_slug, new.role)
      is distinct from (old.channel_id, old.member_kind, old.user_id, old.agent_slug, old.role) then
      raise exception 'The personal onboarding group has a fixed membership';
    end if;
  end if;
  if TG_OP = 'DELETE' then return old; end if;
  if new.tenant_id <> c.tenant_id then raise exception 'Group and member must belong to the same agent computer'; end if;
  if exists (
    select 1 from public.feed_channel_members m left join public.agents a on a.tenant_id = c.tenant_id and a.slug = m.agent_slug
    where m.channel_id = c.id and m.member_kind = 'agent' and (a.id is null or a.status = 'deleted' or
      (a.run_visibility is distinct from 'public' and (c.visibility <> 'members' or a.run_visibility is distinct from 'private' or a.owner_user_id is null
        or not exists (select 1 from public.feed_channel_members h where h.channel_id = c.id and h.member_kind = 'user')
        or (not exists (select 1 from public.feed_channel_members h where h.channel_id = c.id and h.member_kind = 'user' and h.user_id = a.owner_user_id)
          and exists (select 1 from public.feed_channel_members h where h.channel_id = c.id and h.member_kind = 'user' and h.user_id <> a.owner_user_id
            and not exists (select 1 from public.agent_members g where g.agent_id = a.id and g.tenant_id = c.tenant_id and g.user_id = h.user_id and g.role in ('runner', 'editor')))))))) then
    raise exception 'Share private agents with every group member before changing the group audience';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "private"."guard_group_audience"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."guard_onboarding_agent"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'auth'
    AS $$
begin
  if TG_OP = 'INSERT' then
    -- Pin the conflicting row until the upsert finishes. A bare EXISTS can
    -- race a DELETE and turn this candidate into a new, unprotected insert.
    -- FOR UPDATE matches the upsert's eventual lock and avoids two concurrent
    -- mirrors taking weaker locks and deadlocking while upgrading them.
    perform 1 from public.agents a
      where a.tenant_id = new.tenant_id and a.slug = new.slug
      for update;
    if found then return new; end if;
  end if;

  if TG_OP = 'UPDATE' and (new.tenant_id, new.slug, new.owner_user_id, new.run_visibility, coalesce(new.cloneable, false))
    is distinct from (old.tenant_id, old.slug, old.owner_user_id, old.run_visibility, coalesce(old.cloneable, false))
    and exists (select 1 from public.member_onboardings o where o.tenant_id = old.tenant_id
      and old.slug in (o.agent_manager_slug, o.project_manager_slug, o.office_agent_slug)) then
    raise exception 'This agent has personal onboarding history and cannot be shared or transferred';
  end if;
  -- New or recreated slugs still must have the bound member's private identity.
  if exists (select 1 from public.member_onboardings o where o.tenant_id = new.tenant_id
    and new.slug in (o.agent_manager_slug, o.project_manager_slug, o.office_agent_slug)
    and (new.owner_user_id is distinct from o.user_id or new.run_visibility is distinct from 'private' or coalesce(new.cloneable, false))) then
    raise exception 'This agent has personal onboarding history and cannot be shared or transferred';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "private"."guard_onboarding_agent"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."guard_onboarding_agent_grant"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'auth'
    AS $$
declare a public.agents%rowtype;
begin
  select * into a from public.agents where id = new.agent_id for update;
  if exists (select 1 from public.member_onboardings o where o.tenant_id = a.tenant_id
    and a.slug in (o.agent_manager_slug, o.project_manager_slug, o.office_agent_slug) and new.user_id <> o.user_id) then
    raise exception 'This agent has personal onboarding history and cannot be shared';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "private"."guard_onboarding_agent_grant"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."guard_onboarding_bindings"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'auth'
    AS $$
declare s text; a public.agents%rowtype;
begin
  if TG_OP = 'UPDATE' and (new.tenant_id <> old.tenant_id or new.user_id <> old.user_id
    or (old.channel_id is not null and new.channel_id is distinct from old.channel_id)
    or (old.project_id is not null and new.project_id is distinct from old.project_id)
    or (old.agent_manager_slug is not null and new.agent_manager_slug is distinct from old.agent_manager_slug)
    or (old.project_manager_slug is not null and new.project_manager_slug is distinct from old.project_manager_slug)
    or (old.office_agent_slug is not null and new.office_agent_slug is distinct from old.office_agent_slug)) then
    raise exception 'Personal onboarding resource bindings cannot be reassigned';
  end if;
  -- A deleted agent must not prevent recording an error or releasing a lease.
  -- Existing bindings are immutable; sharing guards and point-of-use checks
  -- protect them. Only new bindings need this canonical identity validation.
  if TG_OP = 'UPDATE' and (new.agent_manager_slug, new.project_manager_slug, new.office_agent_slug)
    is not distinct from (old.agent_manager_slug, old.project_manager_slug, old.office_agent_slug) then
    return new;
  end if;
  foreach s in array array[new.agent_manager_slug, new.project_manager_slug, new.office_agent_slug] loop
    if s is null then continue; end if;
    select * into a from public.agents where tenant_id = new.tenant_id and slug = s for update;
    if not found or a.owner_user_id is distinct from new.user_id or a.run_visibility is distinct from 'private' or a.status = 'deleted'
      or coalesce(a.cloneable, false) or exists (select 1 from public.agent_members m where m.agent_id = a.id and m.user_id <> new.user_id) then
      raise exception 'Personal onboarding requires private agents owned exclusively by this member';
    end if;
  end loop;
  return new;
end;
$$;


ALTER FUNCTION "private"."guard_onboarding_bindings"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."guard_onboarding_drive_object"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'auth'
    AS $$
declare o public.member_onboardings%rowtype;
begin
  if TG_OP = 'UPDATE' and old.onboarding_id is not null and
    (new.onboarding_id, new.tenant_id, new.owner_user_id, new.owner_agent_id, new.onboarding_agent_slugs)
      is distinct from (old.onboarding_id, old.tenant_id, old.owner_user_id, old.owner_agent_id, old.onboarding_agent_slugs) then
    raise exception 'Personal onboarding files cannot be reassigned or shared';
  end if;
  if new.onboarding_id is not null then
    select * into o from public.member_onboardings where id = new.onboarding_id;
    if not found or o.tenant_id <> new.tenant_id or new.owner_user_id is distinct from o.user_id
      or new.owner_agent_id is not null or new.visibility <> 'user' or new.parent_id is not null
      or not (new.onboarding_agent_slugs <@ array_remove(array[o.agent_manager_slug, o.project_manager_slug, o.office_agent_slug], null)) then
      raise exception 'Personal onboarding files must remain private to their owner and bound agents';
    end if;
  end if;
  return new;
end;
$$;


ALTER FUNCTION "private"."guard_onboarding_drive_object"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."guard_onboarding_group"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'auth'
    AS $$
begin
  if TG_OP = 'UPDATE' and new.visibility is distinct from old.visibility then
    raise exception 'Group visibility is fixed when the group is created';
  end if;
  if TG_OP = 'UPDATE' and old.onboarding_owner_user_id is not null and
    (new.tenant_id, new.id, new.onboarding_owner_user_id, new.created_by, new.visibility)
      is distinct from (old.tenant_id, old.id, old.onboarding_owner_user_id, old.created_by, old.visibility) then
    raise exception 'The personal onboarding group audience cannot change';
  end if;
  if new.onboarding_owner_user_id is not null and not exists (select 1 from public.member_onboardings o
    where o.tenant_id = new.tenant_id and o.user_id = new.onboarding_owner_user_id and o.channel_id = new.id
      and o.agent_manager_slug is not null and o.project_manager_slug is not null) then
    raise exception 'The personal onboarding group must match its reserved record';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "private"."guard_onboarding_group"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."guard_onboarding_project_member"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'auth'
    AS $$
declare o public.member_onboardings%rowtype; target uuid;
begin
  if TG_OP = 'UPDATE' and (new.tenant_id, new.project_id, new.member_kind, new.user_id, new.agent_slug)
    is distinct from (old.tenant_id, old.project_id, old.member_kind, old.user_id, old.agent_slug) then
    raise exception 'Remove and add a project member instead of reassigning its identity';
  end if;
  target := case when TG_OP = 'DELETE' then old.project_id else new.project_id end;
  select * into o from public.member_onboardings where project_id = target;
  if not found then return coalesce(new, old); end if;
  if TG_OP = 'DELETE' then
    if exists (select 1 from public.task_projects where id = target)
      and exists (select 1 from public.tenant_members where tenant_id = o.tenant_id and user_id = o.user_id) then
      raise exception 'The personal onboarding project has a fixed audience';
    end if;
    return old;
  end if;
  if new.tenant_id <> o.tenant_id or ((new.member_kind = 'user' and new.user_id = o.user_id and new.role = 'owner')
    or (new.member_kind = 'agent' and new.agent_slug = o.agent_manager_slug and new.role = 'viewer')
    or (new.member_kind = 'agent' and new.agent_slug = o.project_manager_slug and new.role = 'contributor')) is not true then
    raise exception 'The personal onboarding project has a fixed audience';
  end if;
  if TG_OP = 'UPDATE' and (new.project_id, new.member_kind, new.user_id, new.agent_slug, new.role)
    is distinct from (old.project_id, old.member_kind, old.user_id, old.agent_slug, old.role) then
    raise exception 'The personal onboarding project has a fixed audience';
  end if;
  return new;
end;
$$;


ALTER FUNCTION "private"."guard_onboarding_project_member"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."is_project_member"("p_tenant_id" "uuid", "p_project_id" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select (select auth.uid()) is not null and exists (
    select 1 from public.project_members m
    where m.tenant_id = p_tenant_id
      and m.project_id = p_project_id
      and m.member_kind = 'user'
      and m.user_id = (select auth.uid())
  );
$$;


ALTER FUNCTION "private"."is_project_member"("p_tenant_id" "uuid", "p_project_id" "uuid") OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."project_comments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "project_id" "uuid" NOT NULL,
    "anchor_kind" "text" NOT NULL,
    "anchor_ref" "text" NOT NULL,
    "parent_id" "uuid",
    "author_id" "uuid",
    "agent_id" "uuid",
    "body" "text" NOT NULL,
    "resolved_at" timestamp with time zone,
    "resolved_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "reactions" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "status" "text" DEFAULT 'complete'::"text" NOT NULL,
    "card" "jsonb",
    "turn_id" "uuid",
    "seq" bigint,
    CONSTRAINT "project_comments_anchor_kind_check" CHECK (("anchor_kind" = ANY (ARRAY['project'::"text", 'topic'::"text", 'task'::"text", 'page'::"text", 'table'::"text", 'table_row'::"text", 'app'::"text"]))),
    CONSTRAINT "project_comments_status_ck" CHECK (("status" = ANY (ARRAY['streaming'::"text", 'complete'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."project_comments" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."project_comment_payload"("c" "public"."project_comments") RETURNS "jsonb"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $$
  select jsonb_build_object(
    'id', c.id, 'project_id', c.project_id, 'anchor_kind', c.anchor_kind, 'anchor_ref', c.anchor_ref,
    'parent_id', c.parent_id, 'author_id', c.author_id, 'agent_id', c.agent_id, 'body', c.body,
    'status', c.status, 'card', c.card, 'turn_id', c.turn_id, 'seq', c.seq,
    'reactions', c.reactions, 'resolved_at', c.resolved_at,
    'created_at', c.created_at, 'updated_at', c.updated_at
  );
$$;


ALTER FUNCTION "private"."project_comment_payload"("c" "public"."project_comments") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."project_comments_event"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if TG_OP = 'DELETE' then
    -- A cascade from a deleted project or tenant finds no parent here and
    -- records nothing (the event row would fail its foreign keys).
    if private.project_turns_enabled(OLD.project_id)
       and exists (select 1 from public.tenants t where t.id = OLD.tenant_id) then
      perform private.discussion_append_event('project:' || OLD.project_id::text, OLD.tenant_id, OLD.project_id, null,
        'message.deleted', OLD.id, OLD.turn_id,
        jsonb_build_object('id', OLD.id, 'parent_id', OLD.parent_id, 'anchor_kind', OLD.anchor_kind, 'anchor_ref', OLD.anchor_ref));
    end if;
    return OLD;
  end if;
  if NEW.seq is not null and private.project_turns_enabled(NEW.project_id) then
    insert into public.discussion_events (stream, seq, tenant_id, project_id, type, message_id, turn_id, payload)
      values ('project:' || NEW.project_id::text, NEW.seq, NEW.tenant_id, NEW.project_id,
        case when TG_OP = 'INSERT' then 'message.created' else 'message.updated' end,
        NEW.id, NEW.turn_id, private.project_comment_payload(NEW));
  end if;
  return NEW;
end;
$$;


ALTER FUNCTION "private"."project_comments_event"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."project_comments_seq"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if private.project_turns_enabled(NEW.project_id) then
    NEW.seq := private.discussion_next_seq('project:' || NEW.project_id::text, NEW.tenant_id, NEW.project_id, null);
  end if;
  return NEW;
end;
$$;


ALTER FUNCTION "private"."project_comments_seq"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."project_turns_enabled"("p_project" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select coalesce((select p.agent_engine = 'turns' from public.task_projects p where p.id = p_project), false);
$$;


ALTER FUNCTION "private"."project_turns_enabled"("p_project" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."record_member_onboarding_intent"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'auth'
    AS $$
declare member_locale text; metadata jsonb; anonymous boolean;
begin
  select raw_user_meta_data, is_anonymous into metadata, anonymous from auth.users where id = new.user_id;
  if coalesce(anonymous, false) or metadata->>'embed' is not null then return new; end if;
  member_locale := case when metadata->>'locale' in ('en', 'ja', 'zh-CN') then metadata->>'locale' else 'ja' end;
  insert into public.member_onboardings (tenant_id, user_id, locale)
    values (new.tenant_id, new.user_id, member_locale) on conflict (tenant_id, user_id) do nothing;
  return new;
end;
$$;


ALTER FUNCTION "private"."record_member_onboarding_intent"() OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."task_comments" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "ticket_id" "uuid" NOT NULL,
    "author_id" "uuid",
    "agent_id" "uuid",
    "body" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "parent_id" "uuid",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "reactions" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "status" "text" DEFAULT 'complete'::"text" NOT NULL,
    "card" "jsonb",
    "turn_id" "uuid",
    "seq" bigint,
    CONSTRAINT "task_comments_status_ck" CHECK (("status" = ANY (ARRAY['streaming'::"text", 'complete'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."task_comments" OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."task_comment_payload"("c" "public"."task_comments") RETURNS "jsonb"
    LANGUAGE "sql" IMMUTABLE
    SET "search_path" TO ''
    AS $$
  select jsonb_build_object(
    'id', c.id, 'ticket_id', c.ticket_id, 'parent_id', c.parent_id,
    'author_id', c.author_id, 'agent_id', c.agent_id, 'body', c.body,
    'status', c.status, 'card', c.card, 'turn_id', c.turn_id, 'seq', c.seq,
    'reactions', c.reactions, 'created_at', c.created_at, 'updated_at', c.updated_at
  );
$$;


ALTER FUNCTION "private"."task_comment_payload"("c" "public"."task_comments") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."task_comments_event"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if TG_OP = 'DELETE' then
    if private.ticket_turns_enabled(OLD.ticket_id)
       and exists (select 1 from public.tenants t where t.id = OLD.tenant_id) then
      perform private.discussion_append_event('ticket:' || OLD.ticket_id::text, OLD.tenant_id, null, OLD.ticket_id,
        'message.deleted', OLD.id, OLD.turn_id, jsonb_build_object('id', OLD.id, 'parent_id', OLD.parent_id));
    end if;
    return OLD;
  end if;
  if NEW.seq is not null and private.ticket_turns_enabled(NEW.ticket_id) then
    insert into public.discussion_events (stream, seq, tenant_id, ticket_id, type, message_id, turn_id, payload)
      values ('ticket:' || NEW.ticket_id::text, NEW.seq, NEW.tenant_id, NEW.ticket_id,
        case when TG_OP = 'INSERT' then 'message.created' else 'message.updated' end,
        NEW.id, NEW.turn_id, private.task_comment_payload(NEW));
  end if;
  return NEW;
end;
$$;


ALTER FUNCTION "private"."task_comments_event"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."task_comments_seq"() RETURNS "trigger"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if private.ticket_turns_enabled(NEW.ticket_id) then
    NEW.seq := private.discussion_next_seq('ticket:' || NEW.ticket_id::text, NEW.tenant_id, null, NEW.ticket_id);
  end if;
  return NEW;
end;
$$;


ALTER FUNCTION "private"."task_comments_seq"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "private"."ticket_turns_enabled"("p_ticket" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select coalesce((
    select t.agent_engine = 'turns' and coalesce(p.agent_engine = 'turns', true)
    from public.task_tickets t left join public.task_projects p on p.id = t.project_id
    where t.id = p_ticket
  ), false);
$$;


ALTER FUNCTION "private"."ticket_turns_enabled"("p_ticket" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."agent_turn_cancel"("p_turn" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  return private.agent_turn_finish(p_turn, 'cancelled', null, null);
end;
$$;


ALTER FUNCTION "public"."agent_turn_cancel"("p_turn" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."agent_turn_chain"("p_turn" "uuid", "p_body" "text", "p_agents" "jsonb") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_turn public.agent_turns;
begin
  select * into v_turn from public.agent_turns where id = p_turn for update;
  if v_turn.id is null then raise exception 'turn not found'; end if;
  if v_turn.surface <> 'project' or v_turn.status <> 'done' or v_turn.reply_message_id is null then
    raise exception 'turn cannot hand off';
  end if;
  if p_body is not null then
    update public.project_comments set body = p_body
      where id = v_turn.reply_message_id and turn_id = p_turn and body is distinct from p_body;
  end if;
  return jsonb_build_object('turns',
    private.agent_turns_open(v_turn, v_turn.reply_message_id, p_agents, v_turn.requested_by, v_turn.mention_depth + 1));
end;
$$;


ALTER FUNCTION "public"."agent_turn_chain"("p_turn" "uuid", "p_body" "text", "p_agents" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."agent_turn_complete"("p_turn" "uuid", "p_outcome" "text", "p_error" "text", "p_failure_body" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  if p_outcome not in ('done', 'failed', 'stopped') then raise exception 'invalid turn outcome'; end if;
  return private.agent_turn_finish(p_turn,
    case p_outcome when 'stopped' then 'cancelled' else p_outcome end, p_error, p_failure_body);
end;
$$;


ALTER FUNCTION "public"."agent_turn_complete"("p_turn" "uuid", "p_outcome" "text", "p_error" "text", "p_failure_body" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."agent_turn_delivered"("p_turn" "uuid", "p_message_ids" "uuid"[], "p_lease_seconds" integer) RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_turn public.agent_turns;
begin
  select * into v_turn from public.agent_turns where id = p_turn for update;
  if v_turn.id is null then return null; end if;
  update public.agent_turn_inputs set delivered_at = now()
    where turn_id = p_turn and message_id = any(p_message_ids) and delivered_at is null;
  if v_turn.status = 'ready' then
    update public.agent_turns set
      status = 'delivered', attempts = attempts + 1, delivered_at = now(),
      lease_until = now() + make_interval(secs => p_lease_seconds),
      claimed_until = null, next_attempt_at = null, last_error = null, updated_at = now()
    where id = p_turn;
    perform private.agent_turn_note(p_turn);
    return 'delivered';
  end if;
  update public.agent_turns set claimed_until = null, next_attempt_at = null, updated_at = now() where id = p_turn;
  return v_turn.status;
end;
$$;


ALTER FUNCTION "public"."agent_turn_delivered"("p_turn" "uuid", "p_message_ids" "uuid"[], "p_lease_seconds" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."agent_turn_delivery_failed"("p_turn" "uuid", "p_error" "text", "p_retry_seconds" integer, "p_max_attempts" integer, "p_failure_body" "text") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_turn public.agent_turns;
begin
  select * into v_turn from public.agent_turns where id = p_turn for update;
  if v_turn.id is null then return null; end if;
  if v_turn.status = 'ready' then
    if v_turn.attempts + 1 >= p_max_attempts then
      update public.agent_turns set attempts = attempts + 1 where id = p_turn;
      perform private.agent_turn_finish(p_turn, 'failed', p_error, p_failure_body);
      return 'failed';
    end if;
    update public.agent_turns set
      attempts = attempts + 1, claimed_until = null, last_error = p_error,
      next_attempt_at = now() + make_interval(secs => least(p_retry_seconds * power(2, v_turn.attempts), 300)),
      updated_at = now()
    where id = p_turn;
    return 'ready';
  end if;
  update public.agent_turns set claimed_until = null, last_error = p_error,
    next_attempt_at = now() + make_interval(secs => p_retry_seconds), updated_at = now()
  where id = p_turn;
  return v_turn.status;
end;
$$;


ALTER FUNCTION "public"."agent_turn_delivery_failed"("p_turn" "uuid", "p_error" "text", "p_retry_seconds" integer, "p_max_attempts" integer, "p_failure_body" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."agent_turn_extend_lease"("p_turn" "uuid", "p_lease_seconds" integer) RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_status text;
begin
  update public.agent_turns set lease_until = now() + make_interval(secs => p_lease_seconds),
    claimed_until = null, updated_at = now()
  where id = p_turn and status in ('delivered', 'working')
  returning status into v_status;
  return v_status;
end;
$$;


ALTER FUNCTION "public"."agent_turn_extend_lease"("p_turn" "uuid", "p_lease_seconds" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."agent_turn_heartbeat"("p_turn" "uuid", "p_lease_seconds" integer) RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_turn public.agent_turns;
begin
  select * into v_turn from public.agent_turns where id = p_turn for update;
  if v_turn.id is null then return null; end if;
  if v_turn.status = 'ready' then v_turn.status := private.agent_turn_adopt(p_turn); end if;
  if v_turn.status not in ('delivered', 'working') then return v_turn.status; end if;
  update public.agent_turns set status = 'working',
    lease_until = now() + make_interval(secs => p_lease_seconds), updated_at = now()
  where id = p_turn;
  if v_turn.status = 'delivered' then perform private.agent_turn_note(p_turn); end if;
  return 'working';
end;
$$;


ALTER FUNCTION "public"."agent_turn_heartbeat"("p_turn" "uuid", "p_lease_seconds" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."agent_turn_redeliver"("p_turn" "uuid", "p_max_redeliveries" integer, "p_error" "text", "p_failure_body" "text") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_turn public.agent_turns;
begin
  select * into v_turn from public.agent_turns where id = p_turn for update;
  if v_turn.id is null then return null; end if;
  if v_turn.status not in ('delivered', 'working') then return v_turn.status; end if;
  perform private.agent_turn_close_cards(v_turn, 'failed', true);
  if v_turn.redeliveries >= p_max_redeliveries then
    perform private.agent_turn_finish(p_turn, 'failed', p_error, p_failure_body);
    return 'failed';
  end if;
  update public.agent_turns set status = 'ready', redeliveries = redeliveries + 1, lease_until = null,
    claimed_until = null, next_attempt_at = null, last_error = p_error, updated_at = now()
  where id = p_turn;
  update public.agent_turn_inputs set delivered_at = null where turn_id = p_turn;
  perform private.agent_turn_note(p_turn);
  return 'ready';
end;
$$;


ALTER FUNCTION "public"."agent_turn_redeliver"("p_turn" "uuid", "p_max_redeliveries" integer, "p_error" "text", "p_failure_body" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."agent_turn_retry"("p_turn" "uuid", "p_user" "uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_turn public.agent_turns;
  v_new public.agent_turns;
begin
  select * into v_turn from public.agent_turns where id = p_turn for update;
  if v_turn.id is null then raise exception 'turn not found'; end if;
  if v_turn.status not in ('failed', 'cancelled') then raise exception 'turn is not retryable'; end if;
  if exists (
    select 1 from public.agent_turns t
    where t.conversation_key = v_turn.conversation_key and t.agent_id = v_turn.agent_id
      and t.status in ('queued', 'ready', 'delivered', 'working')
  ) then
    raise exception 'agent is busy in this group';
  end if;
  v_new := private.agent_turn_insert(v_turn, v_turn.trigger_message_id, null, 'ready', p_user, v_turn.mention_depth);
  insert into public.agent_turn_inputs (turn_id, message_id, position)
    select v_new.id, i.message_id, i.position
    from public.agent_turn_inputs i
    where i.turn_id = p_turn and private.agent_turn_message_exists(v_turn.surface, i.message_id);
  perform private.agent_turn_note(v_new.id);
  return private.agent_turn_json(v_new.id);
end;
$$;


ALTER FUNCTION "public"."agent_turn_retry"("p_turn" "uuid", "p_user" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."agent_turn_split"("p_turn" "uuid", "p_message" "uuid", "p_lease_seconds" integer) RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_turn public.agent_turns;
  v_new public.agent_turns;
begin
  select * into v_turn from public.agent_turns where id = p_turn for update;
  if v_turn.id is null
     or not exists (select 1 from public.agent_turn_inputs where turn_id = p_turn and message_id = p_message) then
    raise exception 'turn input not found';
  end if;
  -- Marked first so ending the old turn doesn't carry it into another one.
  update public.agent_turn_inputs set delivered_at = coalesce(delivered_at, now())
    where turn_id = p_turn and message_id = p_message;
  if v_turn.status in ('queued', 'ready', 'delivered', 'working') then
    perform private.agent_turn_finish(p_turn, 'done', null, null);
  end if;

  select * into v_new from public.agent_turns t
    where t.conversation_key = v_turn.conversation_key and t.agent_id = v_turn.agent_id
      and t.status in ('queued', 'ready', 'delivered', 'working')
    for update;
  if v_new.id is null then
    v_new := private.agent_turn_insert(v_turn, p_message, null, 'working',
      (private.agent_turn_message(v_turn.surface, p_message)->>'author_id')::uuid, 0);
    update public.agent_turns set attempts = 1, delivered_at = now(),
      lease_until = now() + make_interval(secs => p_lease_seconds)
    where id = v_new.id;
  else
    update public.agent_turns set status = 'working', attempts = greatest(attempts, 1),
      delivered_at = coalesce(delivered_at, now()), claimed_until = null,
      lease_until = now() + make_interval(secs => p_lease_seconds), updated_at = now()
    where id = v_new.id;
  end if;
  update public.agent_turn_inputs set turn_id = v_new.id,
    position = coalesce((select max(i.position) + 1 from public.agent_turn_inputs i where i.turn_id = v_new.id), 0)
    where turn_id = p_turn and message_id = p_message;
  perform private.agent_turn_note(v_new.id);
  return v_new.id;
end;
$$;


ALTER FUNCTION "public"."agent_turn_split"("p_turn" "uuid", "p_message" "uuid", "p_lease_seconds" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."agent_turns_claim"("p_limit" integer, "p_claim_seconds" integer, "p_tenant_cap" integer, "p_tenant" "uuid" DEFAULT NULL::"uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  r record;
  v_out jsonb := '[]'::jsonb;
  v_count integer := 0;
  v_active integer;
  v_started jsonb := '{}'::jsonb;
  v_started_n integer;
begin
  -- A queued turn whose predecessor is gone (its agent was deleted) is next.
  for r in
    update public.agent_turns t set status = 'ready', updated_at = now()
      where t.status = 'queued' and t.after_turn_id is null
        and (p_tenant is null or t.tenant_id = p_tenant)
      returning t.id
  loop
    perform private.agent_turn_note(r.id);
  end loop;

  for r in
    select t.id, t.tenant_id, t.status from public.agent_turns t
    where (p_tenant is null or t.tenant_id = p_tenant)
      and coalesce(t.claimed_until, '-infinity'::timestamptz) < now()
      and coalesce(t.next_attempt_at, '-infinity'::timestamptz) <= now()
      and (
        t.status = 'ready'
        or (t.status in ('delivered', 'working') and exists (
          select 1 from public.agent_turn_inputs i
          where i.turn_id = t.id and i.delivered_at is null
            and private.agent_turn_message_exists(t.surface, i.message_id)))
      )
    order by t.created_at
    for update of t skip locked
    limit greatest(p_limit, 1) * 4
  loop
    exit when v_count >= p_limit;
    if r.status = 'ready' then
      select count(*) into v_active from public.agent_turns a
        where a.tenant_id = r.tenant_id and a.status in ('delivered', 'working');
      v_started_n := coalesce((v_started->>r.tenant_id::text)::integer, 0);
      continue when v_active + v_started_n >= p_tenant_cap;
      v_started := jsonb_set(v_started, array[r.tenant_id::text], to_jsonb(v_started_n + 1));
    end if;
    update public.agent_turns set claimed_until = now() + make_interval(secs => p_claim_seconds), updated_at = now()
      where id = r.id;
    v_out := v_out || jsonb_build_array(private.agent_turn_delivery_json(r.id));
    v_count := v_count + 1;
  end loop;
  return v_out;
end;
$$;


ALTER FUNCTION "public"."agent_turns_claim"("p_limit" integer, "p_claim_seconds" integer, "p_tenant_cap" integer, "p_tenant" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."agent_turns_claim_expired"("p_limit" integer, "p_claim_seconds" integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare r record; v_out jsonb := '[]'::jsonb;
begin
  for r in
    select t.id from public.agent_turns t
    where t.status in ('delivered', 'working') and t.lease_until < now()
      and coalesce(t.claimed_until, '-infinity'::timestamptz) < now()
    order by t.lease_until
    for update of t skip locked
    limit greatest(p_limit, 1)
  loop
    update public.agent_turns set claimed_until = now() + make_interval(secs => p_claim_seconds), updated_at = now()
      where id = r.id;
    v_out := v_out || jsonb_build_array(private.agent_turn_json(r.id));
  end loop;
  return v_out;
end;
$$;


ALTER FUNCTION "public"."agent_turns_claim_expired"("p_limit" integer, "p_claim_seconds" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."chat_sessions_bump_last_reply_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  if new.session_id is null then
    return new;
  end if;
  if new.status not in ('succeeded', 'failed', 'cancelled', 'timeout') then
    return new;
  end if;
  if old.status in ('succeeded', 'failed', 'cancelled', 'timeout') then
    return new;
  end if;
  update public.chat_sessions
    set last_reply_at = greatest(
      coalesce(last_reply_at, '-infinity'::timestamptz),
      coalesce(new.completed_at, now())
    )
    where id = new.session_id;
  return new;
end;
$$;


ALTER FUNCTION "public"."chat_sessions_bump_last_reply_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."client_card_settle"("p_link" "uuid", "p_account" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_link public.client_card_links;
  v_seq bigint;
  v_turn uuid;
begin
  select * into v_link from public.client_card_links where id = p_link;
  if v_link.id is null then raise exception 'card link not found'; end if;
  -- One at a time per card.
  perform pg_advisory_xact_lock(
    hashtextextended('client-card:' || v_link.message_id::text || ':' || v_link.request_index::text, 0)
  );
  if exists (
    select 1 from public.client_card_links l
    where l.message_id = v_link.message_id and l.request_index = v_link.request_index and l.settled_at is not null
  ) then
    update public.client_card_links set settled_at = now() where id = p_link and settled_at is null;
    return jsonb_build_object('settled', false);
  end if;
  update public.client_card_links set settled_at = now(), winner = true where id = p_link;
  update public.client_conversations set last_seq = last_seq + 1, updated_at = now()
    where id = v_link.conversation_id returning last_seq into v_seq;
  select m.turn_id into v_turn from public.client_messages m where m.id = v_link.message_id;
  insert into public.client_events
    (client_id, client_computer_id, tenant_id, conversation_id, seq, type, turn_id, message_id, payload)
    values (v_link.client_id, v_link.client_computer_id, v_link.tenant_id, v_link.conversation_id, v_seq,
      'card.completed', v_turn, v_link.message_id,
      jsonb_build_object('card', jsonb_build_object(
        'message_id', v_link.message_id, 'index', v_link.request_index, 'kind', v_link.kind,
        'target', v_link.target, 'turn_id', v_turn, 'account', p_account,
        'opened_by', v_link.opened_by, 'opened_by_name', v_link.opened_by_name
      )));
  return jsonb_build_object('settled', true, 'seq', v_seq);
end;
$$;


ALTER FUNCTION "public"."client_card_settle"("p_link" "uuid", "p_account" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."client_card_start"("p_link" "uuid") RETURNS "text"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_link public.client_card_links;
begin
  select * into v_link from public.client_card_links where id = p_link for update;
  if v_link.id is null then raise exception 'card link not found'; end if;
  if v_link.settled_at is not null then return 'settled'; end if;
  if v_link.expires_at < now() then return 'expired'; end if;
  perform pg_advisory_xact_lock(
    hashtextextended('client-card-start:' || v_link.agent_id::text || ':' || v_link.target, 0)
  );
  if exists (
    select 1 from public.client_card_links o
    where o.agent_id = v_link.agent_id and o.target = v_link.target and o.id <> v_link.id
      and o.settled_at is null and o.started_at > now() - interval '15 minutes'
      and (o.opened_by is null or v_link.opened_by is null or o.opened_by <> v_link.opened_by)
  ) then
    return 'busy';
  end if;
  update public.client_card_links set started_at = now() where id = p_link;
  return 'started';
end;
$$;


ALTER FUNCTION "public"."client_card_start"("p_link" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."client_computer_claim"("p_client" "uuid", "p_mode" "text", "p_external_id" "text", "p_name" "text", "p_locale" "text", "p_owner_email" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_limit integer;
  v_row public.api_client_computers;
  v_count integer;
begin
  select c.computer_limit into v_limit from public.api_clients c where c.id = p_client for update;
  if v_limit is null then raise exception 'client not found'; end if;
  select * into v_row from public.api_client_computers c
    where c.client_id = p_client and c.mode = p_mode and c.external_id = p_external_id
    for update;
  if v_row.id is not null and v_row.status in ('provisioning', 'ready') then
    return jsonb_build_object('outcome', 'existing', 'computer', to_jsonb(v_row));
  end if;
  if v_row.id is not null and v_row.tenant_id is not null then
    return jsonb_build_object('outcome', 'cleanup', 'computer', to_jsonb(v_row));
  end if;
  select count(*) into v_count from public.api_client_computers c
    where c.client_id = p_client and c.created_by_api and c.status in ('provisioning', 'ready');
  if v_count >= v_limit then return jsonb_build_object('outcome', 'limit'); end if;
  if v_row.id is null then
    insert into public.api_client_computers
      (client_id, mode, external_id, status, name, locale, owner_email, created_by_api)
      values (p_client, p_mode, p_external_id, 'provisioning', p_name, p_locale, p_owner_email, true)
      returning * into v_row;
  else
    update public.api_client_computers set
      status = 'provisioning', last_error = null, name = p_name, locale = p_locale,
      owner_email = p_owner_email, owner_user_id = null, created_by_api = true
      where id = v_row.id returning * into v_row;
  end if;
  return jsonb_build_object('outcome', 'claimed', 'computer', to_jsonb(v_row));
end;
$$;


ALTER FUNCTION "public"."client_computer_claim"("p_client" "uuid", "p_mode" "text", "p_external_id" "text", "p_name" "text", "p_locale" "text", "p_owner_email" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."client_computer_event"("p_computer" "uuid", "p_type" "text", "p_payload" "jsonb") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_computer public.api_client_computers; v_event uuid;
begin
  if p_type not in ('computer.ready', 'computer.failed') then raise exception 'not a computer event'; end if;
  select * into v_computer from public.api_client_computers where id = p_computer;
  if v_computer.id is null then raise exception 'computer not found'; end if;
  insert into public.client_events (client_id, client_computer_id, type, payload)
    values (v_computer.client_id, v_computer.id, p_type, coalesce(p_payload, '{}'::jsonb))
    returning id into v_event;
  return v_event;
end;
$$;


ALTER FUNCTION "public"."client_computer_event"("p_computer" "uuid", "p_type" "text", "p_payload" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."client_computer_tenant"("p_computer" "uuid", "p_slug" "text", "p_name" "text") RETURNS "uuid"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_tenant uuid;
begin
  insert into public.tenants (slug, name) values (p_slug, p_name) returning id into v_tenant;
  update public.api_client_computers set tenant_id = v_tenant
    where id = p_computer and status = 'provisioning' and tenant_id is null;
  if not found then raise exception 'computer is not waiting for an agent computer'; end if;
  return v_tenant;
end;
$$;


ALTER FUNCTION "public"."client_computer_tenant"("p_computer" "uuid", "p_slug" "text", "p_name" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."client_event_settle"("p_event" "uuid", "p_delivered" boolean, "p_error" "text", "p_retry_seconds" integer) RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
begin
  update public.client_events set
    attempts = attempts + 1,
    claimed_until = null,
    delivered_at = case when p_delivered then now() else delivered_at end,
    gave_up_at = case when not p_delivered and p_retry_seconds is null then now() else gave_up_at end,
    next_attempt_at = case when not p_delivered and p_retry_seconds is not null
      then now() + make_interval(secs => p_retry_seconds) else next_attempt_at end,
    last_error = case when p_delivered then null else left(p_error, 1000) end
  where id = p_event and delivered_at is null and gave_up_at is null;
end;
$$;


ALTER FUNCTION "public"."client_event_settle"("p_event" "uuid", "p_delivered" boolean, "p_error" "text", "p_retry_seconds" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."client_events_claim"("p_limit" integer, "p_claim_seconds" integer, "p_conversation" "uuid" DEFAULT NULL::"uuid") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  r record;
  v_out jsonb := '[]'::jsonb;
  v_count integer := 0;
  v_event public.client_events;
begin
  for r in
    select distinct on (e.conversation_id) e.id, e.conversation_id, e.next_attempt_at, e.claimed_until
    from public.client_events e
    join public.api_clients k on k.id = e.client_id
    where e.delivered_at is null and e.gave_up_at is null and e.conversation_id is not null
      and k.status = 'active' and k.webhook_url is not null
      and (p_conversation is null or e.conversation_id = p_conversation)
    order by e.conversation_id, e.seq
  loop
    exit when v_count >= greatest(p_limit, 1);
    continue when r.next_attempt_at > now() or coalesce(r.claimed_until, '-infinity'::timestamptz) > now();
    -- One claimer per conversation: whoever holds the row decides.
    perform 1 from public.client_conversations c where c.id = r.conversation_id for update skip locked;
    continue when not found;
    update public.client_events e set claimed_until = now() + make_interval(secs => p_claim_seconds)
      where e.id = r.id and e.delivered_at is null and e.gave_up_at is null
        and coalesce(e.claimed_until, '-infinity'::timestamptz) < now()
        and not exists (
          select 1 from public.client_events x
          where x.conversation_id = e.conversation_id and x.delivered_at is null and x.gave_up_at is null
            and x.seq < e.seq
        )
      returning * into v_event;
    continue when v_event.id is null;
    v_out := v_out || jsonb_build_array(to_jsonb(v_event));
    v_count := v_count + 1;
    v_event := null;
  end loop;

  if p_conversation is null then
    for r in
      select e.id from public.client_events e
      join public.api_clients k on k.id = e.client_id
      where e.conversation_id is null and e.delivered_at is null and e.gave_up_at is null
        and k.status = 'active' and k.webhook_url is not null
        and e.next_attempt_at <= now() and coalesce(e.claimed_until, '-infinity'::timestamptz) < now()
      order by e.created_at
      for update of e skip locked
      limit greatest(p_limit, 1)
    loop
      exit when v_count >= greatest(p_limit, 1);
      update public.client_events e set claimed_until = now() + make_interval(secs => p_claim_seconds)
        where e.id = r.id returning * into v_event;
      v_out := v_out || jsonb_build_array(to_jsonb(v_event));
      v_count := v_count + 1;
    end loop;
  end if;
  return v_out;
end;
$$;


ALTER FUNCTION "public"."client_events_claim"("p_limit" integer, "p_claim_seconds" integer, "p_conversation" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."client_events_prune"("p_before" timestamp with time zone) RETURNS bigint
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_events bigint; v_messages bigint;
begin
  delete from public.client_events where created_at < p_before;
  get diagnostics v_events = row_count;
  delete from public.client_messages m
    where m.created_at < p_before
      and not exists (
        select 1 from public.agent_turns t
        where t.status in ('queued', 'ready', 'delivered', 'working')
          and (t.id = m.turn_id or exists (
            select 1 from public.agent_turn_inputs i where i.turn_id = t.id and i.message_id = m.id))
      );
  get diagnostics v_messages = row_count;
  return v_events + v_messages;
end;
$$;


ALTER FUNCTION "public"."client_events_prune"("p_before" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."client_post_message"("p_computer" "uuid", "p_conversation" "text", "p_kind" "text", "p_title" "text", "p_message" "text", "p_author" "text", "p_author_name" "text", "p_body" "text", "p_sent_at" timestamp with time zone, "p_recent" "jsonb", "p_attachments" "jsonb", "p_agents" "jsonb", "p_locale" "text", "p_model" "text" DEFAULT NULL::"text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_computer public.api_client_computers;
  v_conversation public.client_conversations;
  v_message public.client_messages;
  v_like public.agent_turns;
  v_turns jsonb;
begin
  select * into v_computer from public.api_client_computers where id = p_computer;
  if v_computer.id is null then raise exception 'computer not found'; end if;
  if coalesce(p_conversation, '') = '' or coalesce(p_message, '') = '' or coalesce(p_author, '') = '' then
    raise exception 'conversation, message and author ids are required';
  end if;

  insert into public.client_conversations (tenant_id, client_computer_id, external_id, kind, title)
    values (v_computer.tenant_id, v_computer.id, p_conversation, coalesce(p_kind, 'group'), p_title)
    on conflict (client_computer_id, external_id) do nothing;
  select * into v_conversation from public.client_conversations c
    where c.client_computer_id = v_computer.id and c.external_id = p_conversation;

  begin
    insert into public.client_messages
      (tenant_id, conversation_id, external_id, author_external_id, author_name, body, recent, attachments, sent_at, model)
      values (v_computer.tenant_id, v_conversation.id, p_message, p_author, p_author_name, p_body, p_recent,
        p_attachments, p_sent_at, nullif(p_model, ''))
      returning * into v_message;
  exception when unique_violation then
    select * into v_message from public.client_messages m
      where m.conversation_id = v_conversation.id and m.external_id = p_message;
    if v_message.id is null then raise exception 'message id already used'; end if;
    return jsonb_build_object(
      'conversation_id', v_conversation.id,
      'message', private.client_message_payload(v_message) - 'recent',
      'replayed', true,
      'turns', coalesce((
        select jsonb_agg(private.agent_turn_json(i.turn_id) || jsonb_build_object('joined', false))
        from public.agent_turn_inputs i where i.message_id = v_message.id
      ), '[]'::jsonb)
    );
  end;

  v_like.tenant_id := v_computer.tenant_id;
  v_like.surface := 'client';
  v_like.client_conversation_id := v_conversation.id;
  v_like.locale := p_locale;
  v_turns := private.agent_turns_open(v_like, v_message.id, p_agents, null, 0);

  update public.client_conversations c
    set kind = coalesce(p_kind, c.kind), title = coalesce(p_title, c.title), updated_at = now()
    where c.id = v_conversation.id
      and (c.kind is distinct from coalesce(p_kind, c.kind) or c.title is distinct from coalesce(p_title, c.title));

  return jsonb_build_object(
    'conversation_id', v_conversation.id,
    'message', private.client_message_payload(v_message) - 'recent',
    'replayed', false,
    'turns', v_turns
  );
end;
$$;


ALTER FUNCTION "public"."client_post_message"("p_computer" "uuid", "p_conversation" "text", "p_kind" "text", "p_title" "text", "p_message" "text", "p_author" "text", "p_author_name" "text", "p_body" "text", "p_sent_at" timestamp with time zone, "p_recent" "jsonb", "p_attachments" "jsonb", "p_agents" "jsonb", "p_locale" "text", "p_model" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."client_usage_summary"("p_client" "uuid", "p_mode" "text", "p_from" timestamp with time zone, "p_to" timestamp with time zone, "p_group" "text", "p_computer" "uuid", "p_conversation" "text", "p_agent" "text", "p_author" "text", "p_timezone" "text", "p_limit" integer) RETURNS TABLE("group_key" "text", "turns" bigint, "provider" "text", "model" "text", "model_calls" bigint, "input_tokens" bigint, "cached_input_tokens" bigint, "cache_write_tokens" bigint, "output_tokens" bigint, "reasoning_tokens" bigint, "cost_usd" numeric, "unpriced_rows" bigint, "more" boolean)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  with picked as (
    select u.*,
      case p_group
        when 'day' then to_char(u.completed_at at time zone coalesce(p_timezone, 'UTC'), 'YYYY-MM-DD')
        when 'computer' then u.client_computer_id::text
        when 'conversation' then u.client_computer_id::text || ':' || u.conversation_external_id
        when 'agent' then u.agent_slug
        when 'author' then coalesce(u.author_external_id, '')
        when 'model' then u.provider || '/' || u.model
        else ''
      end as k
    from public.client_turn_usage u
    where u.client_id = p_client and u.mode = p_mode
      and u.completed_at >= p_from and u.completed_at < p_to
      and (p_computer is null or u.client_computer_id = p_computer)
      and (p_conversation is null or u.conversation_external_id = p_conversation)
      and (p_agent is null or u.agent_slug = p_agent)
      and (p_author is null or u.author_external_id = p_author)
  ),
  keys as (
    select p.k, count(distinct p.turn_id) as turns, sum(p.input_tokens + p.output_tokens) as tokens
    from picked p group by p.k
  ),
  ranked as (
    select k.k, k.turns,
      row_number() over (order by (case when p_group = 'day' then null else k.tokens end) desc nulls last, k.k) as rn,
      count(*) over () as total_keys
    from keys k
  ),
  per_model as (
    select p.k, p.provider, p.model,
      sum(p.model_calls)::bigint as model_calls, sum(p.input_tokens)::bigint as input_tokens,
      sum(p.cached_input_tokens)::bigint as cached_input_tokens, sum(p.cache_write_tokens)::bigint as cache_write_tokens,
      sum(p.output_tokens)::bigint as output_tokens, sum(p.reasoning_tokens)::bigint as reasoning_tokens,
      sum(p.cost_usd) as cost_usd, count(*) filter (where p.cost_usd is null) as unpriced_rows
    from picked p group by p.k, p.provider, p.model
  )
  select r.k, r.turns, m.provider, m.model, m.model_calls, m.input_tokens, m.cached_input_tokens,
    m.cache_write_tokens, m.output_tokens, m.reasoning_tokens, m.cost_usd, m.unpriced_rows,
    r.total_keys > greatest(p_limit, 1) as more
  from ranked r join per_model m on m.k = r.k
  where r.rn <= greatest(p_limit, 1)
  order by r.rn, m.provider, m.model;
$$;


ALTER FUNCTION "public"."client_usage_summary"("p_client" "uuid", "p_mode" "text", "p_from" timestamp with time zone, "p_to" timestamp with time zone, "p_group" "text", "p_computer" "uuid", "p_conversation" "text", "p_agent" "text", "p_author" "text", "p_timezone" "text", "p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."discussion_events_prune"("p_before" timestamp with time zone) RETURNS bigint
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_count bigint;
begin
  delete from public.discussion_events where created_at < p_before;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;


ALTER FUNCTION "public"."discussion_events_prune"("p_before" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."embed_frame_ancestors"("p_slug" "text") RETURNS "text"[]
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select c.allowed_origins
  from public.embed_workspace_configs c
  join public.tenants t on t.id = c.tenant_id
  where t.slug = p_slug and c.enabled
  limit 1;
$$;


ALTER FUNCTION "public"."embed_frame_ancestors"("p_slug" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."feed_agent_message_put"("p_turn" "uuid", "p_message" "uuid", "p_body" "text", "p_card" "jsonb", "p_final" boolean, "p_lease_seconds" integer) RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_turn public.agent_turns;
  v_existing jsonb;
  v_payload jsonb;
  v_parent uuid;
  v_status text := case when p_final then 'complete' else 'streaming' end;
  v_card jsonb;
  v_feed public.feed_messages;
  v_project public.project_comments;
  v_ticket public.task_comments;
  v_client public.client_messages;
begin
  select * into v_turn from public.agent_turns where id = p_turn for update;
  if v_turn.id is null then raise exception 'turn not found'; end if;
  -- A run writing for a `ready` turn has it; the delivery's answer was lost.
  if v_turn.status = 'ready' then v_turn.status := private.agent_turn_adopt(p_turn); end if;
  if v_turn.status not in ('delivered', 'working') then
    return jsonb_build_object('ok', false, 'turn_status', v_turn.status);
  end if;
  -- Who asked rides on the card, so Stop is offered to them even after a
  -- redirect changed whom the card names.
  v_card := case when p_card is null then null
    else p_card || jsonb_build_object('requested_by', v_turn.requested_by) end;

  v_existing := private.agent_turn_message(v_turn.surface, p_message);
  if v_existing is null then
    select (private.agent_turn_message(v_turn.surface, i.message_id)->>'parent_id')::uuid into v_parent
      from public.agent_turn_inputs i
      where i.turn_id = p_turn and i.delivered_at is not null
      order by i.position desc limit 1;
    if v_turn.surface = 'group' then
      insert into public.feed_messages (id, tenant_id, channel_id, parent_id, agent_id, body, status, card, turn_id)
        values (p_message, v_turn.tenant_id, v_turn.channel_id, v_parent, v_turn.agent_id, p_body, v_status, v_card, p_turn)
        returning * into v_feed;
      update public.feed_channels set last_message_at = v_feed.created_at where id = v_turn.channel_id;
      v_payload := private.feed_message_payload(v_feed);
    elsif v_turn.surface = 'project' then
      insert into public.project_comments
        (id, tenant_id, project_id, anchor_kind, anchor_ref, parent_id, agent_id, body, status, card, turn_id)
        values (p_message, v_turn.tenant_id, v_turn.project_id, v_turn.anchor_kind, v_turn.anchor_ref, v_parent,
          v_turn.agent_id, p_body, v_status, v_card, p_turn)
        returning * into v_project;
      if v_turn.anchor_kind = 'topic' then
        update public.project_topics set last_message_at = v_project.created_at
          where project_id = v_turn.project_id and id::text = v_turn.anchor_ref;
      end if;
      v_payload := private.project_comment_payload(v_project);
    elsif v_turn.surface = 'client' then
      insert into public.client_messages (id, tenant_id, conversation_id, agent_id, body, status, card, turn_id)
        values (p_message, v_turn.tenant_id, v_turn.client_conversation_id, v_turn.agent_id, p_body, v_status, v_card, p_turn)
        returning * into v_client;
      v_payload := private.client_message_payload(v_client);
    else
      insert into public.task_comments (id, tenant_id, ticket_id, parent_id, agent_id, body, status, card, turn_id)
        values (p_message, v_turn.tenant_id, v_turn.ticket_id, v_parent, v_turn.agent_id, p_body, v_status, v_card, p_turn)
        returning * into v_ticket;
      v_payload := private.task_comment_payload(v_ticket);
    end if;
  elsif (v_existing->>'turn_id') is distinct from p_turn::text then
    raise exception 'message belongs to another turn';
  elsif v_turn.surface = 'group' then
    update public.feed_messages set body = p_body, card = v_card, status = v_status
      where id = p_message returning * into v_feed;
    v_payload := private.feed_message_payload(v_feed);
  elsif v_turn.surface = 'project' then
    update public.project_comments set body = p_body, card = v_card, status = v_status
      where id = p_message returning * into v_project;
    v_payload := private.project_comment_payload(v_project);
  elsif v_turn.surface = 'client' then
    update public.client_messages set body = p_body, card = v_card, status = v_status, updated_at = now()
      where id = p_message returning * into v_client;
    v_payload := private.client_message_payload(v_client);
  else
    update public.task_comments set body = p_body, card = v_card, status = v_status
      where id = p_message returning * into v_ticket;
    v_payload := private.task_comment_payload(v_ticket);
  end if;

  update public.agent_turns set status = 'working', reply_message_id = p_message,
    first_frame_at = coalesce(first_frame_at, now()),
    lease_until = now() + make_interval(secs => p_lease_seconds), updated_at = now()
  where id = p_turn;
  if v_turn.status = 'delivered' then perform private.agent_turn_note(p_turn); end if;

  return jsonb_build_object('ok', true, 'turn_status', 'working', 'message', v_payload);
end;
$$;


ALTER FUNCTION "public"."feed_agent_message_put"("p_turn" "uuid", "p_message" "uuid", "p_body" "text", "p_card" "jsonb", "p_final" boolean, "p_lease_seconds" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."feed_events_prune"("p_before" timestamp with time zone) RETURNS bigint
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare v_count bigint;
begin
  delete from public.feed_events where created_at < p_before;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;


ALTER FUNCTION "public"."feed_events_prune"("p_before" timestamp with time zone) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."feed_message_turns"("p_message" "uuid", "p_agents" "jsonb", "p_requested_by" "uuid", "p_locale" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_message public.feed_messages;
  v_agent jsonb;
  v_turn public.agent_turns;
  v_prev uuid;
  v_joined boolean;
  v_turns jsonb := '[]'::jsonb;
begin
  select * into v_message from public.feed_messages where id = p_message;
  if v_message.id is null or not private.feed_turns_enabled(v_message.channel_id) then
    raise exception 'message not found';
  end if;
  for v_agent in select value from jsonb_array_elements(coalesce(p_agents, '[]'::jsonb)) loop
    v_turn := null;
    v_joined := true;
    select * into v_turn from public.agent_turns t
      where t.channel_id = v_message.channel_id and t.agent_id = (v_agent->>'id')::uuid
        and t.status in ('queued', 'ready', 'delivered', 'working')
      for update;
    if v_turn.id is null then
      begin
        insert into public.agent_turns
          (tenant_id, surface, channel_id, agent_id, agent_slug, trigger_message_id, after_turn_id, status, requested_by, locale)
          values (v_message.tenant_id, 'group', v_message.channel_id, (v_agent->>'id')::uuid, v_agent->>'slug',
            v_message.id, v_prev, case when v_prev is null then 'ready' else 'queued' end, p_requested_by, p_locale)
          returning * into v_turn;
        v_joined := false;
      exception when unique_violation then
        select * into v_turn from public.agent_turns t
          where t.channel_id = v_message.channel_id and t.agent_id = (v_agent->>'id')::uuid
            and t.status in ('queued', 'ready', 'delivered', 'working')
          for update;
      end;
    end if;
    insert into public.agent_turn_inputs (turn_id, message_id, position)
      values (v_turn.id, v_message.id,
        coalesce((select max(i.position) + 1 from public.agent_turn_inputs i where i.turn_id = v_turn.id), 0))
      on conflict do nothing;
    perform private.agent_turn_note(v_turn.id);
    v_turns := v_turns || jsonb_build_array(private.agent_turn_json(v_turn.id) || jsonb_build_object('joined', v_joined));
    v_prev := v_turn.id;
  end loop;
  return v_turns;
end;
$$;


ALTER FUNCTION "public"."feed_message_turns"("p_message" "uuid", "p_agents" "jsonb", "p_requested_by" "uuid", "p_locale" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."feed_navigation_state"("p_tenant" "uuid", "p_user" "uuid", "p_channels" "uuid"[]) RETURNS TABLE("channel_id" "uuid", "last_read_at" timestamp with time zone, "has_unread" boolean, "notification_mode" "text")
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select c.id, rs.last_read_at, exists (
    select 1 from public.feed_messages m
    left join public.feed_thread_read_state tr on tr.parent_id = m.parent_id and tr.user_id = p_user
    where m.tenant_id = p_tenant and m.channel_id = c.id
      and (m.agent_id is not null or m.author_id is distinct from p_user)
      and m.created_at > coalesce(case when m.parent_id is null then rs.last_read_at
        else greatest(tr.last_read_at, rs.replies_read_before) end, '-infinity'::timestamptz)
  ), coalesce(p.mode, 'mentions')
  from public.feed_channels c
  left join public.feed_read_state rs on rs.channel_id = c.id and rs.user_id = p_user
  left join public.feed_notification_preferences p on p.channel_id = c.id and p.user_id = p_user
  where c.tenant_id = p_tenant and c.id = any(p_channels);
$$;


ALTER FUNCTION "public"."feed_navigation_state"("p_tenant" "uuid", "p_user" "uuid", "p_channels" "uuid"[]) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."feed_post_message"("p_tenant" "uuid", "p_channel" "uuid", "p_author" "uuid", "p_message_id" "uuid", "p_parent" "uuid", "p_body" "text", "p_agents" "jsonb", "p_locale" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_message public.feed_messages;
  v_agent jsonb;
  v_turn public.agent_turns;
  v_prev uuid;
  v_joined boolean;
  v_turns jsonb := '[]'::jsonb;
begin
  if not exists (
    select 1 from public.feed_channels c
    where c.id = p_channel and c.tenant_id = p_tenant and c.archived_at is null and c.agent_engine = 'turns'
  ) then
    raise exception 'group not found';
  end if;

  begin
    insert into public.feed_messages (id, tenant_id, channel_id, parent_id, author_id, body)
      values (coalesce(p_message_id, gen_random_uuid()), p_tenant, p_channel, p_parent, p_author, p_body)
      returning * into v_message;
  exception when unique_violation then
    select * into v_message from public.feed_messages m
      where m.id = p_message_id and m.tenant_id = p_tenant and m.channel_id = p_channel
        and m.author_id = p_author and m.agent_id is null;
    if v_message.id is null or v_message.body <> p_body or v_message.parent_id is distinct from p_parent then
      raise exception 'message id already used';
    end if;
    return jsonb_build_object(
      'message', private.feed_message_payload(v_message),
      'replayed', true,
      'turns', coalesce((
        select jsonb_agg(private.agent_turn_json(i.turn_id) || jsonb_build_object('joined', false))
        from public.agent_turn_inputs i where i.message_id = v_message.id
      ), '[]'::jsonb)
    );
  end;

  update public.feed_channels set last_message_at = v_message.created_at where id = p_channel;

  for v_agent in select value from jsonb_array_elements(coalesce(p_agents, '[]'::jsonb)) loop
    v_turn := null;
    v_joined := true;
    select * into v_turn from public.agent_turns t
      where t.channel_id = p_channel and t.agent_id = (v_agent->>'id')::uuid
        and t.status in ('queued', 'ready', 'delivered', 'working')
      for update;
    if v_turn.id is null then
      begin
        insert into public.agent_turns
          (tenant_id, surface, channel_id, agent_id, agent_slug, trigger_message_id, after_turn_id, status, requested_by, locale)
          values (p_tenant, 'group', p_channel, (v_agent->>'id')::uuid, v_agent->>'slug', v_message.id, v_prev,
            case when v_prev is null then 'ready' else 'queued' end, p_author, p_locale)
          returning * into v_turn;
        v_joined := false;
      exception when unique_violation then
        -- Another post started this agent's turn a moment ago: join it.
        select * into v_turn from public.agent_turns t
          where t.channel_id = p_channel and t.agent_id = (v_agent->>'id')::uuid
            and t.status in ('queued', 'ready', 'delivered', 'working')
          for update;
      end;
    end if;
    insert into public.agent_turn_inputs (turn_id, message_id, position)
      values (v_turn.id, v_message.id,
        coalesce((select max(i.position) + 1 from public.agent_turn_inputs i where i.turn_id = v_turn.id), 0))
      on conflict do nothing;
    perform private.agent_turn_note(v_turn.id);
    v_turns := v_turns || jsonb_build_array(private.agent_turn_json(v_turn.id) || jsonb_build_object('joined', v_joined));
    v_prev := v_turn.id;
  end loop;

  return jsonb_build_object('message', private.feed_message_payload(v_message), 'replayed', false, 'turns', v_turns);
end;
$$;


ALTER FUNCTION "public"."feed_post_message"("p_tenant" "uuid", "p_channel" "uuid", "p_author" "uuid", "p_message_id" "uuid", "p_parent" "uuid", "p_body" "text", "p_agents" "jsonb", "p_locale" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."feed_thread_inbox"("p_tenant" "uuid", "p_user" "uuid", "p_channels" "uuid"[], "p_before" timestamp with time zone DEFAULT NULL::timestamp with time zone, "p_before_id" "uuid" DEFAULT NULL::"uuid") RETURNS TABLE("id" "uuid", "channel_id" "uuid", "last_activity_at" timestamp with time zone, "reply_count" bigint, "has_unread" boolean)
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select root.id, root.channel_id, replies.latest, replies.total, exists (
    select 1 from public.feed_messages unread where unread.parent_id = root.id
      and unread.tenant_id = p_tenant
      and (unread.agent_id is not null or unread.author_id is distinct from p_user)
      and unread.created_at > coalesce(greatest(tr.last_read_at, rs.replies_read_before), '-infinity'::timestamptz)
  )
  from public.feed_messages root
  cross join lateral (select max(r.created_at) as latest, count(*) as total from public.feed_messages r where r.parent_id = root.id and r.tenant_id = p_tenant) replies
  left join public.feed_thread_read_state tr on tr.parent_id = root.id and tr.user_id = p_user
  left join public.feed_read_state rs on rs.channel_id = root.channel_id and rs.user_id = p_user
  where root.tenant_id = p_tenant and root.channel_id = any(p_channels) and root.parent_id is null and replies.total > 0
    and (root.author_id = p_user or strpos(root.body, '<@u:' || p_user::text) > 0 or exists (
      select 1 from public.feed_messages participation where participation.parent_id = root.id and participation.tenant_id = p_tenant
        and (participation.author_id = p_user or strpos(participation.body, '<@u:' || p_user::text) > 0)
    ))
    and (p_before is null or (replies.latest, root.id) < (p_before, p_before_id))
  order by replies.latest desc, root.id desc limit 31;
$$;


ALTER FUNCTION "public"."feed_thread_inbox"("p_tenant" "uuid", "p_user" "uuid", "p_channels" "uuid"[], "p_before" timestamp with time zone, "p_before_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_tenant_admin"("t" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'auth'
    AS $$
  select exists (
    select 1 from public.tenant_members tm
    where tm.tenant_id = t
      and tm.user_id = auth.uid()
      and tm.role in ('owner', 'admin')
  );
$$;


ALTER FUNCTION "public"."is_tenant_admin"("t" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."is_tenant_member"("t" "uuid") RETURNS boolean
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public', 'auth'
    AS $$
  select exists (
    select 1 from public.tenant_members tm
    where tm.tenant_id = t and tm.user_id = auth.uid()
  );
$$;


ALTER FUNCTION "public"."is_tenant_member"("t" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."list_project_chats"("p_tenant_id" "uuid", "p_user_id" "uuid", "p_project_id" "uuid" DEFAULT NULL::"uuid", "p_limit" integer DEFAULT 50, "p_offset" integer DEFAULT 0, "p_search" "text" DEFAULT NULL::"text") RETURNS TABLE("project_id" "uuid", "project_name" "text", "anchor_kind" "text", "anchor_ref" "text", "title" "text", "last_message_at" timestamp with time zone, "preview" "text")
    LANGUAGE "sql" STABLE
    SET "search_path" TO ''
    AS $_$
  select c.project_id, p.name, c.anchor_kind, c.anchor_ref,
    coalesce(t.name, regexp_replace(regexp_replace(c.anchor_ref, '^.*/', ''), '\.(md|html?)$', '', 'i')),
    c.updated_at, left(c.body, 200)
  from (
    select distinct on (pc.project_id, pc.anchor_kind, pc.anchor_ref)
      pc.project_id, pc.anchor_kind, pc.anchor_ref, pc.updated_at, pc.body
    from public.project_comments pc
    join public.project_members pm on pm.project_id = pc.project_id
      and pm.tenant_id = pc.tenant_id and pm.member_kind = 'user' and pm.user_id = p_user_id
    where pc.tenant_id = p_tenant_id
      and (p_project_id is null or pc.project_id = p_project_id)
      and pc.anchor_kind in ('topic', 'page', 'table', 'app')
    order by pc.project_id, pc.anchor_kind, pc.anchor_ref, pc.updated_at desc, pc.id desc
  ) c
  join public.task_projects p on p.id = c.project_id and p.tenant_id = p_tenant_id
  left join public.project_topics t on c.anchor_kind = 'topic' and t.id::text = c.anchor_ref
    and t.project_id = c.project_id and t.tenant_id = p_tenant_id
  where (c.anchor_kind <> 'topic' or (t.id is not null and t.archived_at is null))
    and (p_search is null or position(lower(p_search) in lower(
      p.name || ' ' || coalesce(t.name, c.anchor_ref) || ' ' || left(c.body, 200)
    )) > 0)
  order by c.updated_at desc, c.project_id, c.anchor_kind, c.anchor_ref
  limit greatest(1, least(p_limit, 101)) offset greatest(0, p_offset);
$_$;


ALTER FUNCTION "public"."list_project_chats"("p_tenant_id" "uuid", "p_user_id" "uuid", "p_project_id" "uuid", "p_limit" integer, "p_offset" integer, "p_search" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."mark_feed_visible"("p_tenant" "uuid", "p_user" "uuid", "p_channel" "uuid", "p_message" "uuid", "p_parent" "uuid" DEFAULT NULL::"uuid") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare seen_at timestamptz;
begin
  select created_at into seen_at from public.feed_messages
    where id = p_message and tenant_id = p_tenant and channel_id = p_channel
    and (parent_id is not distinct from p_parent or (p_parent = id and parent_id is null));
  if seen_at is null then raise exception 'message not found'; end if;
  if p_parent is null then
    insert into public.feed_read_state (tenant_id, user_id, channel_id, last_read_at)
      values (p_tenant, p_user, p_channel, seen_at)
      on conflict (channel_id, user_id) do update
      set last_read_at = greatest(public.feed_read_state.last_read_at, excluded.last_read_at);
  else
    insert into public.feed_thread_read_state (tenant_id, user_id, channel_id, parent_id, last_read_at)
      values (p_tenant, p_user, p_channel, p_parent, seen_at)
      on conflict (parent_id, user_id) do update
      set last_read_at = greatest(public.feed_thread_read_state.last_read_at, excluded.last_read_at);
  end if;
end;
$$;


ALTER FUNCTION "public"."mark_feed_visible"("p_tenant" "uuid", "p_user" "uuid", "p_channel" "uuid", "p_message" "uuid", "p_parent" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."member_presence_snapshot"("p_tenant" "uuid") RETURNS "jsonb"
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'user_id', tm.user_id,
        'online', coalesce(mp.last_seen_at > now() - interval '90 seconds', false)
      )
      order by tm.created_at, tm.user_id
    ),
    '[]'::jsonb
  )
  from public.tenant_members tm
  join auth.users u on u.id = tm.user_id
  left join public.member_presence mp
    on mp.tenant_id = tm.tenant_id and mp.user_id = tm.user_id
  where tm.tenant_id = p_tenant
    and not coalesce(u.is_anonymous, false)
    and u.raw_user_meta_data ->> 'embed' is null;
$$;


ALTER FUNCTION "public"."member_presence_snapshot"("p_tenant" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."member_presence_touch"("p_tenant" "uuid", "p_user" "uuid") RETURNS boolean
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
  with written as (
    insert into public.member_presence as mp (tenant_id, user_id, last_seen_at)
    select tm.tenant_id, tm.user_id, now()
    from public.tenant_members tm
    join auth.users u on u.id = tm.user_id
    where tm.tenant_id = p_tenant
      and tm.user_id = p_user
      and not coalesce(u.is_anonymous, false)
      and u.raw_user_meta_data ->> 'embed' is null
    on conflict (tenant_id, user_id) do update
      set last_seen_at = greatest(mp.last_seen_at, excluded.last_seen_at)
    returning 1
  )
  select exists (select 1 from written);
$$;


ALTER FUNCTION "public"."member_presence_touch"("p_tenant" "uuid", "p_user" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."project_post_comment"("p_tenant" "uuid", "p_project" "uuid", "p_anchor_kind" "text", "p_anchor_ref" "text", "p_author" "uuid", "p_message_id" "uuid", "p_parent" "uuid", "p_body" "text", "p_agents" "jsonb", "p_locale" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_message public.project_comments;
  v_like public.agent_turns;
begin
  if not exists (
    select 1 from public.task_projects p
    where p.id = p_project and p.tenant_id = p_tenant and p.agent_engine = 'turns'
  ) then
    raise exception 'project not found';
  end if;
  if p_anchor_kind not in ('topic', 'table', 'page', 'app') or coalesce(p_anchor_ref, '') = '' then
    raise exception 'invalid anchor';
  end if;

  begin
    insert into public.project_comments (id, tenant_id, project_id, anchor_kind, anchor_ref, parent_id, author_id, body)
      values (coalesce(p_message_id, gen_random_uuid()), p_tenant, p_project, p_anchor_kind, p_anchor_ref, p_parent,
        p_author, p_body)
      returning * into v_message;
  exception when unique_violation then
    select * into v_message from public.project_comments c
      where c.id = p_message_id and c.tenant_id = p_tenant and c.project_id = p_project
        and c.anchor_kind = p_anchor_kind and c.anchor_ref = p_anchor_ref
        and c.author_id = p_author and c.agent_id is null;
    if v_message.id is null or v_message.body <> p_body or v_message.parent_id is distinct from p_parent then
      raise exception 'message id already used';
    end if;
    return jsonb_build_object(
      'message', private.project_comment_payload(v_message),
      'replayed', true,
      'turns', coalesce((
        select jsonb_agg(private.agent_turn_json(i.turn_id) || jsonb_build_object('joined', false))
        from public.agent_turn_inputs i where i.message_id = v_message.id
      ), '[]'::jsonb)
    );
  end;

  if p_anchor_kind = 'topic' then
    update public.project_topics set last_message_at = v_message.created_at
      where project_id = p_project and id::text = p_anchor_ref;
  end if;

  v_like.tenant_id := p_tenant;
  v_like.surface := 'project';
  v_like.project_id := p_project;
  v_like.anchor_kind := p_anchor_kind;
  v_like.anchor_ref := p_anchor_ref;
  v_like.locale := p_locale;
  return jsonb_build_object(
    'message', private.project_comment_payload(v_message),
    'replayed', false,
    'turns', private.agent_turns_open(v_like, v_message.id, p_agents, p_author, 0)
  );
end;
$$;


ALTER FUNCTION "public"."project_post_comment"("p_tenant" "uuid", "p_project" "uuid", "p_anchor_kind" "text", "p_anchor_ref" "text", "p_author" "uuid", "p_message_id" "uuid", "p_parent" "uuid", "p_body" "text", "p_agents" "jsonb", "p_locale" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."record_serverless_usage"("p_tenant_id" "uuid", "p_agent_id" "uuid", "p_window_start" timestamp with time zone, "p_window_end" timestamp with time zone, "p_tokens_in" bigint, "p_tokens_out" bigint) RETURNS "void"
    LANGUAGE "sql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  insert into public.usage_rollups (tenant_id, agent_id, window_start, window_end, tokens_in, tokens_out)
  values (p_tenant_id, p_agent_id, p_window_start, p_window_end, p_tokens_in, p_tokens_out)
  on conflict (tenant_id, agent_id, window_start) where agent_id is not null
  do update set
    tokens_in  = coalesce(usage_rollups.tokens_in, 0)  + excluded.tokens_in,
    tokens_out = coalesce(usage_rollups.tokens_out, 0) + excluded.tokens_out,
    window_end = greatest(usage_rollups.window_end, excluded.window_end);
$$;


ALTER FUNCTION "public"."record_serverless_usage"("p_tenant_id" "uuid", "p_agent_id" "uuid", "p_window_start" timestamp with time zone, "p_window_end" timestamp with time zone, "p_tokens_in" bigint, "p_tokens_out" bigint) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."replace_agent_member_grants"("p_tenant" "uuid", "p_agent" "uuid", "p_grants" "jsonb") RETURNS "void"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public', 'auth'
    AS $$
begin
  perform 1 from public.agents where id = p_agent and tenant_id = p_tenant for update;
  if not found then raise exception 'Agent not found'; end if;
  if jsonb_typeof(p_grants) is distinct from 'array' then raise exception 'Grants must be an array'; end if;
  if exists (select 1 from jsonb_to_recordset(p_grants) as g(user_id uuid, role text)
    where g.role not in ('runner', 'editor') or g.role is null or g.user_id is null
      or not exists (select 1 from public.tenant_members m where m.tenant_id = p_tenant and m.user_id = g.user_id)) then
    raise exception 'Every grantee must be an agent computer member with a valid access role';
  end if;
  delete from public.agent_members where tenant_id = p_tenant and agent_id = p_agent;
  insert into public.agent_members (tenant_id, agent_id, user_id, role)
    select p_tenant, p_agent, g.user_id, g.role from jsonb_to_recordset(p_grants) as g(user_id uuid, role text);
end;
$$;


ALTER FUNCTION "public"."replace_agent_member_grants"("p_tenant" "uuid", "p_agent" "uuid", "p_grants" "jsonb") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."search_feed_messages"("p_tenant" "uuid", "p_user" "uuid", "p_channels" "uuid"[], "p_query" "text", "p_author_kind" "text" DEFAULT NULL::"text", "p_author" "uuid" DEFAULT NULL::"uuid", "p_before_rank" integer DEFAULT NULL::integer, "p_before" timestamp with time zone DEFAULT NULL::timestamp with time zone, "p_before_id" "uuid" DEFAULT NULL::"uuid", "p_limit" integer DEFAULT 31) RETURNS TABLE("id" "uuid", "channel_id" "uuid", "created_at" timestamp with time zone, "match_rank" integer)
    LANGUAGE "plpgsql" STABLE
    SET "search_path" TO ''
    AS $$
declare
  normalized_query text;
  literal_query text;
begin
  if p_query is null or char_length(p_query) > 200 then return; end if;
  normalized_query := btrim(regexp_replace(lower(normalize(p_query, NFKC)), '[[:space:]]+', ' ', 'g'));
  if normalized_query = '' then return; end if;
  if p_author is not null and (p_author_kind is null or p_author_kind not in ('user', 'agent')) then return; end if;
  if (p_before_rank is not null or p_before is not null or p_before_id is not null)
     and (p_before_rank is null or p_before_rank not between 1 and 3 or p_before is null or p_before_id is null)
  then return; end if;

  -- Space-separated terms are ANDed; punctuation, quotes, OR and leading minus
  -- signs remain literal user text, never executable search-language syntax.
  select string_agg('"' || feed_search.pgroonga_query_escape(term) || '"', ' ')
    into literal_query from unnest(string_to_array(normalized_query, ' ')) as terms(term);

  return query
  with matches as materialized (
    select m.id, m.channel_id, m.created_at,
      btrim(regexp_replace(lower(normalize(m.body, NFKC)), '[[:space:]]+', ' ', 'g')) as normalized_body
    from public.feed_messages m
    join public.feed_channels c on c.id = m.channel_id and c.tenant_id = m.tenant_id
    where m.tenant_id = p_tenant and m.channel_id = any(p_channels)
      and c.archived_at is null
      and exists (select 1 from public.tenant_members tm where tm.tenant_id = p_tenant and tm.user_id = p_user)
      and (c.visibility = 'public' or exists (
        select 1 from public.feed_channel_members cm
        where cm.channel_id = c.id and cm.tenant_id = p_tenant and cm.member_kind = 'user' and cm.user_id = p_user
      ))
      and (p_author is null
        or (p_author_kind = 'user' and m.author_id = p_author and m.agent_id is null)
        or (p_author_kind = 'agent' and m.agent_id = p_author))
      and m.body operator(feed_search.&@~) literal_query
  ), ranked as (
    select matches.id, matches.channel_id, matches.created_at,
      case
        when normalized_body = normalized_query then 3
        when strpos(normalized_body, normalized_query) > 0
          or strpos(normalized_body, replace(normalized_query, ' ', '')) > 0 then 2
        else 1
      end as match_rank
    from matches
  )
  select r.id, r.channel_id, r.created_at, r.match_rank
  from ranked r
  where p_before_rank is null or (r.match_rank, r.created_at, r.id) < (p_before_rank, p_before, p_before_id)
  order by r.match_rank desc, r.created_at desc, r.id desc
  limit greatest(1, least(coalesce(p_limit, 31), 31));
end;
$$;


ALTER FUNCTION "public"."search_feed_messages"("p_tenant" "uuid", "p_user" "uuid", "p_channels" "uuid"[], "p_query" "text", "p_author_kind" "text", "p_author" "uuid", "p_before_rank" integer, "p_before" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_agent_chat_history_sharing"("p_tenant" "uuid", "p_agent" "uuid", "p_owner" "uuid", "p_on" boolean) RETURNS timestamp with time zone
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
declare
  v_at timestamptz;
begin
  update public.agents
     set chat_history_shared_at = case when p_on then coalesce(chat_history_shared_at, now()) else null end
   where tenant_id = p_tenant and id = p_agent and owner_user_id = p_owner
  returning chat_history_shared_at into v_at;
  if not found then
    raise exception 'Only the agent''s owner can change Share chat history';
  end if;
  return v_at;
end;
$$;


ALTER FUNCTION "public"."set_agent_chat_history_sharing"("p_tenant" "uuid", "p_agent" "uuid", "p_owner" "uuid", "p_on" boolean) OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_drive_object_ready_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  if new.status = 'ready' and new.ready_at is null then
    new.ready_at := now();
  end if;
  return new;
end;
$$;


ALTER FUNCTION "public"."set_drive_object_ready_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."set_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;


ALTER FUNCTION "public"."set_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."tenant_drive_used_bytes"("p_tenant_id" "uuid") RETURNS bigint
    LANGUAGE "sql" STABLE SECURITY DEFINER
    SET "search_path" TO 'public'
    AS $$
  select coalesce(sum(size_bytes), 0)::bigint
  from public.drive_objects
  where tenant_id = p_tenant_id
    and status = 'ready'
    and trashed_at is null;
$$;


ALTER FUNCTION "public"."tenant_drive_used_bytes"("p_tenant_id" "uuid") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."ticket_post_comment"("p_tenant" "uuid", "p_ticket" "uuid", "p_author" "uuid", "p_message_id" "uuid", "p_parent" "uuid", "p_body" "text", "p_agents" "jsonb", "p_locale" "text") RETURNS "jsonb"
    LANGUAGE "plpgsql" SECURITY DEFINER
    SET "search_path" TO ''
    AS $$
declare
  v_message public.task_comments;
  v_like public.agent_turns;
begin
  if not exists (select 1 from public.task_tickets t where t.id = p_ticket and t.tenant_id = p_tenant)
     or not private.ticket_turns_enabled(p_ticket) then
    raise exception 'ticket not found';
  end if;

  begin
    insert into public.task_comments (id, tenant_id, ticket_id, parent_id, author_id, body)
      values (coalesce(p_message_id, gen_random_uuid()), p_tenant, p_ticket, p_parent, p_author, p_body)
      returning * into v_message;
  exception when unique_violation then
    select * into v_message from public.task_comments c
      where c.id = p_message_id and c.tenant_id = p_tenant and c.ticket_id = p_ticket
        and c.author_id = p_author and c.agent_id is null;
    if v_message.id is null or v_message.body <> p_body or v_message.parent_id is distinct from p_parent then
      raise exception 'message id already used';
    end if;
    return jsonb_build_object(
      'message', private.task_comment_payload(v_message),
      'replayed', true,
      'turns', coalesce((
        select jsonb_agg(private.agent_turn_json(i.turn_id) || jsonb_build_object('joined', false))
        from public.agent_turn_inputs i where i.message_id = v_message.id
      ), '[]'::jsonb)
    );
  end;

  v_like.tenant_id := p_tenant;
  v_like.surface := 'ticket';
  v_like.ticket_id := p_ticket;
  v_like.locale := p_locale;
  return jsonb_build_object(
    'message', private.task_comment_payload(v_message),
    'replayed', false,
    'turns', private.agent_turns_open(v_like, v_message.id, p_agents, p_author, 0)
  );
end;
$$;


ALTER FUNCTION "public"."ticket_post_comment"("p_tenant" "uuid", "p_ticket" "uuid", "p_author" "uuid", "p_message_id" "uuid", "p_parent" "uuid", "p_body" "text", "p_agents" "jsonb", "p_locale" "text") OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."touch_auto_approve_rules_updated_at"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  new.updated_at := now();
  return new;
end;
$$;


ALTER FUNCTION "public"."touch_auto_approve_rules_updated_at"() OWNER TO "postgres";


CREATE OR REPLACE FUNCTION "public"."validate_active_runtime_row"() RETURNS "trigger"
    LANGUAGE "plpgsql"
    AS $$
begin
  if new.status = 'active' and new.runtime_provider <> 'local' then
    if new.provider_runtime_id is null or new.runtime_url is null then
      raise exception '% active runtimes require provider_runtime_id and runtime_url', new.runtime_provider;
    end if;

    if not exists (
      select 1
      from public.workspace_runtime_secrets secrets
      where secrets.tenant_id = new.tenant_id
        and secrets.runtime_auth_secret is not null
    ) then
      raise exception '% active runtimes require a runtime_auth_secret', new.runtime_provider;
    end if;
  end if;

  return new;
end;
$$;


ALTER FUNCTION "public"."validate_active_runtime_row"() OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "private"."task_run_notices_linked_2026_12_10" (
    "notification_id" "uuid" NOT NULL,
    "linked_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "private"."task_run_notices_linked_2026_12_10" OWNER TO "postgres";


COMMENT ON TABLE "private"."task_run_notices_linked_2026_12_10" IS 'Inbox lines from before 2026-12-10 that were given their task run''s status and chat thread by 20261210150100. Kept only to undo that; drop once nobody asks.';


CREATE TABLE IF NOT EXISTS "private"."task_ticket_projects_before_one_kind" (
    "ticket_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "project_id" "uuid" NOT NULL,
    "saved_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "private"."task_ticket_projects_before_one_kind" OWNER TO "postgres";


COMMENT ON TABLE "private"."task_ticket_projects_before_one_kind" IS 'The Project each task was filed under before 2026-12-10, when Project tasks became plain tasks. Kept only to undo that; drop once nobody asks for it back.';


CREATE TABLE IF NOT EXISTS "public"."account_file_shares" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "owner_user_id" "uuid" NOT NULL,
    "mac_id" "text" NOT NULL,
    "source" "text" NOT NULL,
    "public_id" "text" NOT NULL,
    "filename" "text" NOT NULL,
    "mime_type" "text" NOT NULL,
    "size_bytes" bigint NOT NULL,
    "r2_key" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "taken_down_at" timestamp with time zone,
    CONSTRAINT "account_file_shares_filename_check" CHECK ((("char_length"("filename") >= 1) AND ("char_length"("filename") <= 255))),
    CONSTRAINT "account_file_shares_mac_id_check" CHECK (("mac_id" ~ '^[A-Za-z0-9_-]{16,64}$'::"text")),
    CONSTRAINT "account_file_shares_mime_type_check" CHECK ((("char_length"("mime_type") >= 1) AND ("char_length"("mime_type") <= 255))),
    CONSTRAINT "account_file_shares_public_id_check" CHECK (("public_id" ~ '^[A-Za-z0-9_-]{32}$'::"text")),
    CONSTRAINT "account_file_shares_size_bytes_check" CHECK ((("size_bytes" >= 0) AND ("size_bytes" <= 26214400))),
    CONSTRAINT "account_file_shares_source_check" CHECK ((("octet_length"("source") >= 1) AND ("octet_length"("source") <= 2048)))
);


ALTER TABLE "public"."account_file_shares" OWNER TO "postgres";


COMMENT ON TABLE "public"."account_file_shares" IS 'Public snapshots shared from a linked Mac, owned by the account; server only.';


CREATE TABLE IF NOT EXISTS "public"."agent_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "agent_id" "uuid",
    "kind" "text" NOT NULL,
    "title" "text",
    "detail" "text",
    "severity" "text" DEFAULT 'info'::"text" NOT NULL,
    "occurred_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "cursor" bigint NOT NULL,
    "langfuse_trace_id" "text",
    "raw_payload" "jsonb",
    "channel" "text",
    "status" "text",
    "trace_id" "text",
    "run_id" "text",
    "tool_call_id" "text",
    "approval_id" "text",
    "external_message_id" "text",
    CONSTRAINT "agent_events_severity_check" CHECK (("severity" = ANY (ARRAY['info'::"text", 'warning'::"text", 'error'::"text", 'critical'::"text"])))
);


ALTER TABLE "public"."agent_events" OWNER TO "postgres";


CREATE SEQUENCE IF NOT EXISTS "public"."agent_events_cursor_seq"
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


ALTER SEQUENCE "public"."agent_events_cursor_seq" OWNER TO "postgres";


ALTER SEQUENCE "public"."agent_events_cursor_seq" OWNED BY "public"."agent_events"."cursor";


CREATE TABLE IF NOT EXISTS "public"."agent_file_links" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "link_id" "text" NOT NULL,
    "agent_slug" "text" NOT NULL,
    "path" "text" NOT NULL,
    "filename" "text" NOT NULL,
    "title" "text",
    "mime_type" "text" NOT NULL,
    "size_bytes" bigint NOT NULL,
    "r2_key" "text" NOT NULL,
    "channel_platform" "text",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "visibility" "text" DEFAULT 'members'::"text" NOT NULL,
    "visibility_changed_at" timestamp with time zone,
    "visibility_changed_by" "text",
    "visibility_changed_by_user_id" "uuid",
    "public_request" "text",
    "public_requested_by" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "ready_at" timestamp with time zone,
    "expires_at" timestamp with time zone,
    CONSTRAINT "agent_file_links_agent_slug_check" CHECK (("agent_slug" ~ '^[a-zA-Z0-9_-]{1,128}$'::"text")),
    CONSTRAINT "agent_file_links_channel_platform_check" CHECK ((("char_length"("channel_platform") >= 1) AND ("char_length"("channel_platform") <= 40))),
    CONSTRAINT "agent_file_links_filename_check" CHECK ((("char_length"("filename") >= 1) AND ("char_length"("filename") <= 255))),
    CONSTRAINT "agent_file_links_link_id_check" CHECK (("link_id" ~ '^[A-Za-z0-9_-]{32}$'::"text")),
    CONSTRAINT "agent_file_links_path_check" CHECK ((("octet_length"("path") >= 1) AND ("octet_length"("path") <= 2048))),
    CONSTRAINT "agent_file_links_public_request_check" CHECK ((("char_length"("public_request") >= 1) AND ("char_length"("public_request") <= 500))),
    CONSTRAINT "agent_file_links_public_requested_by_check" CHECK ((("char_length"("public_requested_by") >= 1) AND ("char_length"("public_requested_by") <= 200))),
    CONSTRAINT "agent_file_links_size_bytes_check" CHECK ((("size_bytes" >= 1) AND ("size_bytes" <= 10485760))),
    CONSTRAINT "agent_file_links_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'ready'::"text"]))),
    CONSTRAINT "agent_file_links_title_check" CHECK ((("char_length"("title") >= 1) AND ("char_length"("title") <= 200))),
    CONSTRAINT "agent_file_links_visibility_changed_by_check" CHECK (("visibility_changed_by" = ANY (ARRAY['agent'::"text", 'member'::"text"]))),
    CONSTRAINT "agent_file_links_visibility_check" CHECK (("visibility" = ANY (ARRAY['members'::"text", 'public'::"text"])))
);


ALTER TABLE "public"."agent_file_links" OWNER TO "postgres";


COMMENT ON TABLE "public"."agent_file_links" IS 'Links agents create to files they wrote: members-only or public; reads and writes via server only.';


COMMENT ON COLUMN "public"."agent_file_links"."expires_at" IS 'When a file link stops working. Null for pages, which do not expire. The cleanup cron deletes the R2 bytes after this time and keeps the row so the link can say it expired.';


CREATE TABLE IF NOT EXISTS "public"."agent_mcp_servers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "transport" "text" DEFAULT 'http'::"text" NOT NULL,
    "url" "text",
    "headers" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "secret_headers_enc" "jsonb",
    "tools_cache" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "auth_type" "text" DEFAULT 'headers'::"text" NOT NULL,
    "oauth_data_enc" "jsonb",
    "oauth_status" "text",
    "oauth_error" "text",
    "oauth_state" "text",
    "lane" "text" DEFAULT 'serverless'::"text" NOT NULL,
    "runtime_mcp_client_id" "text",
    "runtime_server_key" "text",
    "owner_user_id" "uuid",
    "agent_id" "uuid",
    "connected_by_user_id" "uuid",
    CONSTRAINT "agent_mcp_servers_auth_type_check" CHECK (("auth_type" = ANY (ARRAY['headers'::"text", 'oauth'::"text"]))),
    CONSTRAINT "agent_mcp_servers_lane_check" CHECK (("lane" = ANY (ARRAY['serverless'::"text", 'runtime'::"text"]))),
    CONSTRAINT "agent_mcp_servers_oauth_status_check" CHECK (("oauth_status" = ANY (ARRAY['pending'::"text", 'active'::"text", 'error'::"text"]))),
    CONSTRAINT "agent_mcp_servers_transport_check" CHECK (("transport" = ANY (ARRAY['http'::"text", 'sse'::"text", 'streamable-http'::"text", 'stdio'::"text"])))
);


ALTER TABLE "public"."agent_mcp_servers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agent_members" (
    "agent_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "role" "text" DEFAULT 'runner'::"text" NOT NULL,
    CONSTRAINT "agent_members_role_check" CHECK (("role" = ANY (ARRAY['runner'::"text", 'editor'::"text"])))
);


ALTER TABLE "public"."agent_members" OWNER TO "postgres";


COMMENT ON TABLE "public"."agent_members" IS 'Explicit per-member grants on an agent. Rows gate RUN access while the agent is private; rows with role = ''editor'' additionally confer config-edit rights (see src/lib/agents/edit-access.ts), whatever the visibility.';


COMMENT ON COLUMN "public"."agent_members"."role" IS 'What this grant confers: ''runner'' = may chat with / run the agent (the default, and what the share paths give); ''editor'' = may also edit its config — instructions, tools, model, skills. Editing an agent is effectively acting as it (its OAuth credentials are its own, and its scheduled runs are unattended), so ''editor'' is granted only by an explicit human action in the Access tab or by an ownership hand-off, never by a chat tool.';


CREATE TABLE IF NOT EXISTS "public"."agent_questions" (
    "id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "session_id" "uuid" NOT NULL,
    "agent_id" "uuid",
    "agent_slug" "text" NOT NULL,
    "target_user_id" "uuid" NOT NULL,
    "question" "jsonb" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "answer" "jsonb",
    "answered_by" "uuid",
    "answered_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "agent_questions_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'answered'::"text", 'superseded'::"text", 'dismissed'::"text"])))
);


ALTER TABLE "public"."agent_questions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agent_turn_inputs" (
    "turn_id" "uuid" NOT NULL,
    "message_id" "uuid" NOT NULL,
    "position" integer NOT NULL,
    "delivered_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."agent_turn_inputs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."agents" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "slug" "text" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "model" "text" DEFAULT 'anthropic/claude-sonnet-4-6'::"text",
    "heartbeat_enabled" boolean DEFAULT false NOT NULL,
    "heartbeat_cron" "text",
    "heartbeat_timezone" "text" DEFAULT 'UTC'::"text" NOT NULL,
    "next_heartbeat_at" timestamp with time zone,
    "last_heartbeat_at" timestamp with time zone,
    "heartbeat_failure_count" integer DEFAULT 0 NOT NULL,
    "heartbeat_disabled_reason" "text",
    "status" "text" DEFAULT 'provisioning'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "instructions" "text" NOT NULL,
    "tool_names" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "mcp_client_ids" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "skill_names" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "skillsFormat" "text" DEFAULT 'xml'::"text" NOT NULL,
    "kind" "text" DEFAULT 'standard'::"text" NOT NULL,
    "serverless_mcp_server_ids" "uuid"[] DEFAULT '{}'::"uuid"[] NOT NULL,
    "source_agent_id" "uuid",
    "subagent_slugs" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "owner_user_id" "uuid",
    "run_visibility" "text" DEFAULT 'public'::"text" NOT NULL,
    "cloned_from_agent_id" "uuid",
    "template_id" "text",
    "template_version" "text",
    "template_baseline" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "profile_html" "text",
    "cloneable" boolean DEFAULT false NOT NULL,
    "chat_history_shared_at" timestamp with time zone,
    CONSTRAINT "agents_kind_check" CHECK (("kind" = ANY (ARRAY['standard'::"text", 'serverless'::"text"]))),
    CONSTRAINT "agents_run_visibility_check" CHECK (("run_visibility" = ANY (ARRAY['public'::"text", 'private'::"text", 'admins'::"text"]))),
    CONSTRAINT "agents_skillsFormat_check" CHECK (("skillsFormat" = ANY (ARRAY['xml'::"text", 'json'::"text", 'markdown'::"text"]))),
    CONSTRAINT "agents_status_check" CHECK (("status" = ANY (ARRAY['provisioning'::"text", 'active'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."agents" OWNER TO "postgres";


COMMENT ON COLUMN "public"."agents"."mcp_client_ids" IS 'Runtime editor MCP client ids attached to this agent.';


COMMENT ON COLUMN "public"."agents"."skill_names" IS 'Runtime editor skill refs attached to this agent.';


COMMENT ON COLUMN "public"."agents"."skillsFormat" IS 'Format used when injecting attached skills into the agent context.';


COMMENT ON COLUMN "public"."agents"."serverless_mcp_server_ids" IS 'Serverless-lane MCP server refs (agent_mcp_servers.id). Separate from mcp_client_ids (runtime MCP, owned by the agent mirror). Managed control-plane-direct; the runtime mirror never writes this column.';


COMMENT ON COLUMN "public"."agents"."source_agent_id" IS 'When set, this agent is a serverless API copy of source_agent_id; its core config (name/instructions/model/tool_names) is synced from the source at run time. Control-plane only; never written by the runtime mirror.';


COMMENT ON COLUMN "public"."agents"."owner_user_id" IS 'Creator/owner of the agent; always allowed to run it. Null for seeded/managed agents. Control-plane only; never written by the runtime mirror.';


COMMENT ON COLUMN "public"."agents"."run_visibility" IS 'Who may RUN this agent: ''public'' = any workspace member; ''private'' = owner_user_id + agent_members; ''admins'' = owner_user_id + agent_members + tenant owner/admins. Config stays member-readable regardless. Control-plane only.';


COMMENT ON COLUMN "public"."agents"."cloned_from_agent_id" IS 'When set, this agent was cloned (one-time independent snapshot) from cloned_from_agent_id. Provenance only — NOT synced. ON DELETE SET NULL so the clone outlives its source. Control-plane only.';


COMMENT ON COLUMN "public"."agents"."template_id" IS 'Specialist template (SPECIALIST_TEMPLATES.slug) this agent was provisioned from; drives the "update available" affordance. Control-plane only; never written by the runtime mirror.';


COMMENT ON COLUMN "public"."agents"."template_version" IS 'Template semver at install/last-update (e.g. "1.2.0"); compared to the catalog to detect updates.';


COMMENT ON COLUMN "public"."agents"."template_baseline" IS 'Snapshot of the template values shipped at install/last-update ({toolNames, skillNames, model, instructions, name, description}); lets an update distinguish user edits from shipped defaults so it never stomps them.';


COMMENT ON COLUMN "public"."agents"."chat_history_shared_at" IS 'When the owner switched on "Share chat history"; NULL = off. The owner may read other people''s chats with this agent that were created at or after this time.';


CREATE TABLE IF NOT EXISTS "public"."api_client_computers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "uuid" NOT NULL,
    "mode" "text" NOT NULL,
    "tenant_id" "uuid",
    "external_id" "text" NOT NULL,
    "locale" "text" DEFAULT 'ja'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "status" "text" DEFAULT 'ready'::"text" NOT NULL,
    "last_error" "text",
    "name" "text",
    "owner_email" "text",
    "owner_user_id" "uuid",
    "created_by_api" boolean DEFAULT false NOT NULL,
    "status_changed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "api_client_computers_external_ck" CHECK ((("char_length"("external_id") >= 1) AND ("char_length"("external_id") <= 200))),
    CONSTRAINT "api_client_computers_locale_ck" CHECK (("locale" = ANY (ARRAY['en'::"text", 'ja'::"text", 'zh-CN'::"text"]))),
    CONSTRAINT "api_client_computers_mode_ck" CHECK (("mode" = ANY (ARRAY['test'::"text", 'live'::"text"]))),
    CONSTRAINT "api_client_computers_status_ck" CHECK (("status" = ANY (ARRAY['provisioning'::"text", 'ready'::"text", 'failed'::"text", 'deleted'::"text"])))
);


ALTER TABLE "public"."api_client_computers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."api_client_keys" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "uuid" NOT NULL,
    "mode" "text" NOT NULL,
    "key_hash" "text" NOT NULL,
    "key_prefix" "text" NOT NULL,
    "label" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_used_at" timestamp with time zone,
    "revoked_at" timestamp with time zone,
    CONSTRAINT "api_client_keys_mode_ck" CHECK (("mode" = ANY (ARRAY['test'::"text", 'live'::"text"])))
);


ALTER TABLE "public"."api_client_keys" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."api_clients" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "name" "text" NOT NULL,
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "webhook_url" "text",
    "webhook_secret" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "computer_limit" integer DEFAULT 0 NOT NULL,
    CONSTRAINT "api_clients_computer_limit_ck" CHECK (("computer_limit" >= 0)),
    CONSTRAINT "api_clients_name_ck" CHECK ((("char_length"("name") >= 1) AND ("char_length"("name") <= 120))),
    CONSTRAINT "api_clients_status_ck" CHECK (("status" = ANY (ARRAY['active'::"text", 'disabled'::"text"])))
);


ALTER TABLE "public"."api_clients" OWNER TO "postgres";


COMMENT ON TABLE "public"."api_clients" IS 'Products that use Agent OS as their agent provider through the client API (docs/client-api.md).';


COMMENT ON COLUMN "public"."api_clients"."computer_limit" IS 'Agent computers this client may have created through the API at one time. 0: none, staff link them by hand.';


CREATE TABLE IF NOT EXISTS "public"."background_agent_runs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "agent_id" "uuid",
    "session_id" "uuid",
    "task_ticket_id" "uuid",
    "runtime_run_id" "text",
    "idempotency_key" "text",
    "trigger_kind" "text" DEFAULT 'chat'::"text" NOT NULL,
    "status" "text" DEFAULT 'queued'::"text" NOT NULL,
    "created_by" "uuid",
    "owner_user_id" "uuid",
    "started_at" timestamp with time zone,
    "last_heartbeat_at" timestamp with time zone,
    "completed_at" timestamp with time zone,
    "last_error" "text",
    "last_event_seq" integer DEFAULT 0 NOT NULL,
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "background_agent_runs_status_check" CHECK (("status" = ANY (ARRAY['queued'::"text", 'running'::"text", 'waiting_approval'::"text", 'succeeded'::"text", 'failed'::"text", 'cancelled'::"text", 'timeout'::"text"])))
);


ALTER TABLE "public"."background_agent_runs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."background_run_log_archives" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "day" "date" NOT NULL,
    "r2_key" "text" NOT NULL,
    "bytes" bigint NOT NULL,
    "raw_bytes" bigint NOT NULL,
    "files" integer NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."background_run_log_archives" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."channel_connections" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "agent_slug" "text" NOT NULL,
    "platform" "text" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "external_app_id" "text",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "channel_connections_platform_check" CHECK (("platform" = ANY (ARRAY['slack'::"text", 'teams'::"text", 'web'::"text", 'lark'::"text", 'line'::"text", 'voice'::"text", 'imessage'::"text", 'discord'::"text", 'wechat'::"text", 'email'::"text"]))),
    CONSTRAINT "channel_connections_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'active'::"text", 'error'::"text", 'disabled'::"text"])))
);


ALTER TABLE "public"."channel_connections" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."channel_pairing_codes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "agent_slug" "text" NOT NULL,
    "platform" "text" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "code" "text" NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "claimed_at" timestamp with time zone,
    "claimed_external_user_id" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "channel_pairing_codes_platform_check" CHECK (("platform" = 'imessage'::"text"))
);


ALTER TABLE "public"."channel_pairing_codes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."channel_user_links" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "agent_slug" "text" NOT NULL,
    "platform" "text" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "external_user_id" "text" NOT NULL,
    "external_display_name" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "channel_user_links_platform_check" CHECK (("platform" = 'imessage'::"text"))
);


ALTER TABLE "public"."channel_user_links" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."chat_session_read_state" (
    "session_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "last_read_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."chat_session_read_state" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."chat_session_shares" (
    "session_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "shared_by" "uuid",
    "shared_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."chat_session_shares" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."chat_sessions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "user_id" "uuid",
    "title" "text",
    "last_message_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "pinned_at" timestamp with time zone,
    "delegation" "jsonb",
    "attachment_ids" "uuid"[] DEFAULT '{}'::"uuid"[] NOT NULL,
    "channel_platform" "text",
    "channel_resource_id" "text",
    "last_reply_at" timestamp with time zone
);


ALTER TABLE "public"."chat_sessions" OWNER TO "postgres";


COMMENT ON COLUMN "public"."chat_sessions"."last_reply_at" IS 'When an agent run for this thread last reached a terminal status. Maintained by chat_sessions_bump_last_reply_at() on background_agent_runs; compared against chat_session_read_state.last_read_at for the sidebar unread dot.';


CREATE TABLE IF NOT EXISTS "public"."client_card_links" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "uuid" NOT NULL,
    "client_computer_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "conversation_id" "uuid" NOT NULL,
    "message_id" "uuid" NOT NULL,
    "request_index" integer NOT NULL,
    "kind" "text" NOT NULL,
    "target" "text" NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "token_hash" "text" NOT NULL,
    "opened_by" "text",
    "opened_by_name" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "started_at" timestamp with time zone,
    "settled_at" timestamp with time zone,
    "winner" boolean DEFAULT false NOT NULL,
    "told_agent_at" timestamp with time zone,
    CONSTRAINT "client_card_links_index_ck" CHECK ((("request_index" >= 0) AND ("request_index" <= 15))),
    CONSTRAINT "client_card_links_kind_ck" CHECK (("kind" = ANY (ARRAY['connection'::"text", 'channel'::"text"])))
);


ALTER TABLE "public"."client_card_links" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."client_conversations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "client_computer_id" "uuid" NOT NULL,
    "external_id" "text" NOT NULL,
    "kind" "text" DEFAULT 'group'::"text" NOT NULL,
    "title" "text",
    "last_seq" bigint DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "client_conversations_external_ck" CHECK ((("char_length"("external_id") >= 1) AND ("char_length"("external_id") <= 200))),
    CONSTRAINT "client_conversations_kind_ck" CHECK (("kind" = ANY (ARRAY['group'::"text", 'dm'::"text"])))
);


ALTER TABLE "public"."client_conversations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."client_events" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "client_id" "uuid" NOT NULL,
    "client_computer_id" "uuid" NOT NULL,
    "tenant_id" "uuid",
    "conversation_id" "uuid",
    "seq" bigint,
    "type" "text" NOT NULL,
    "turn_id" "uuid",
    "message_id" "uuid",
    "payload" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "next_attempt_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "claimed_until" timestamp with time zone,
    "delivered_at" timestamp with time zone,
    "gave_up_at" timestamp with time zone,
    "last_error" "text",
    CONSTRAINT "client_events_scope_ck" CHECK (((("type" ~~ 'computer.%'::"text") AND ("conversation_id" IS NULL)) OR (("type" !~~ 'computer.%'::"text") AND ("conversation_id" IS NOT NULL) AND ("seq" IS NOT NULL)))),
    CONSTRAINT "client_events_type_ck" CHECK (("type" = ANY (ARRAY['turn.started'::"text", 'turn.updated'::"text", 'turn.completed'::"text", 'turn.failed'::"text", 'turn.cancelled'::"text", 'computer.ready'::"text", 'computer.failed'::"text", 'card.completed'::"text"])))
);


ALTER TABLE "public"."client_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."client_turn_usage" (
    "turn_id" "uuid" NOT NULL,
    "provider" "text" NOT NULL,
    "model" "text" NOT NULL,
    "client_id" "uuid" NOT NULL,
    "mode" "text" NOT NULL,
    "client_computer_id" "uuid" NOT NULL,
    "conversation_id" "uuid",
    "conversation_external_id" "text" NOT NULL,
    "agent_slug" "text" NOT NULL,
    "author_external_id" "text",
    "model_calls" integer DEFAULT 0 NOT NULL,
    "input_tokens" bigint DEFAULT 0 NOT NULL,
    "cached_input_tokens" bigint DEFAULT 0 NOT NULL,
    "cache_write_tokens" bigint DEFAULT 0 NOT NULL,
    "output_tokens" bigint DEFAULT 0 NOT NULL,
    "reasoning_tokens" bigint DEFAULT 0 NOT NULL,
    "cost_usd" numeric(20,10),
    "calls" "jsonb" DEFAULT '[]'::"jsonb" NOT NULL,
    "completed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "client_turn_usage_counts_ck" CHECK ((("model_calls" >= 0) AND ("input_tokens" >= 0) AND ("cached_input_tokens" >= 0) AND ("cache_write_tokens" >= 0) AND ("output_tokens" >= 0) AND ("reasoning_tokens" >= 0) AND (("cost_usd" IS NULL) OR ("cost_usd" >= (0)::numeric)))),
    CONSTRAINT "client_turn_usage_mode_ck" CHECK (("mode" = ANY (ARRAY['test'::"text", 'live'::"text"])))
);


ALTER TABLE "public"."client_turn_usage" OWNER TO "postgres";


COMMENT ON TABLE "public"."client_turn_usage" IS 'Client API: the tokens of each reply, one row per turn and model. A billing ledger: it outlives the turn, the conversation and the agent computer, and goes with the client.';


CREATE TABLE IF NOT EXISTS "public"."data_deletion_jobs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid",
    "tenant_slug" "text",
    "scope" "text" NOT NULL,
    "reason" "text" NOT NULL,
    "target" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "requested_by" "uuid",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "steps" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "attempts" integer DEFAULT 0 NOT NULL,
    "next_attempt_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "lease_until" timestamp with time zone,
    "due_at" timestamp with time zone NOT NULL,
    "last_error" "text",
    "verification" "jsonb",
    "completed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "data_deletion_jobs_reason_check" CHECK ((("char_length"("reason") >= 1) AND ("char_length"("reason") <= 80))),
    CONSTRAINT "data_deletion_jobs_scope_check" CHECK (("scope" = ANY (ARRAY['agent'::"text", 'connection'::"text", 'threads'::"text", 'user'::"text", 'tenant'::"text"]))),
    CONSTRAINT "data_deletion_jobs_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'running'::"text", 'done'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."data_deletion_jobs" OWNER TO "postgres";


COMMENT ON TABLE "public"."data_deletion_jobs" IS 'Durable, verified data deletions (agent, connection, conversations, person, agent computer); run by the data-deletion cron.';


CREATE TABLE IF NOT EXISTS "public"."discussion_event_seqs" (
    "stream" "text" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "project_id" "uuid",
    "ticket_id" "uuid",
    "last_seq" bigint NOT NULL
);


ALTER TABLE "public"."discussion_event_seqs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."discussion_events" (
    "stream" "text" NOT NULL,
    "seq" bigint NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "project_id" "uuid",
    "ticket_id" "uuid",
    "type" "text" NOT NULL,
    "message_id" "uuid",
    "turn_id" "uuid",
    "payload" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "discussion_events_owner_ck" CHECK ((("project_id" IS NULL) <> ("ticket_id" IS NULL))),
    CONSTRAINT "discussion_events_type_ck" CHECK (("type" = ANY (ARRAY['message.created'::"text", 'message.updated'::"text", 'message.deleted'::"text", 'turn.status'::"text"])))
);


ALTER TABLE "public"."discussion_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."drive_folder_shares" (
    "object_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "shared_by" "uuid",
    "shared_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."drive_folder_shares" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."drive_objects" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "owner_agent_id" "uuid",
    "owner_user_id" "uuid",
    "filename" "text" NOT NULL,
    "mime_type" "text",
    "size_bytes" bigint,
    "r2_bucket" "text",
    "r2_key" "text",
    "etag" "text",
    "origin" "text" NOT NULL,
    "visibility" "text" DEFAULT 'tenant'::"text" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "kind" "text" DEFAULT 'file'::"text" NOT NULL,
    "parent_id" "uuid",
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "trashed_at" timestamp with time zone,
    "ready_at" timestamp with time zone,
    "onboarding_id" "uuid",
    "onboarding_agent_slugs" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    CONSTRAINT "drive_objects_kind_check" CHECK (("kind" = ANY (ARRAY['file'::"text", 'folder'::"text"]))),
    CONSTRAINT "drive_objects_origin_check" CHECK (("origin" = ANY (ARRAY['user_upload'::"text", 'agent_generated'::"text", 'workspace_export'::"text", 'channel_inbound'::"text"]))),
    CONSTRAINT "drive_objects_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'ready'::"text", 'archived'::"text", 'failed'::"text"]))),
    CONSTRAINT "drive_objects_storage_invariant" CHECK (((("kind" = 'folder'::"text") AND ("r2_bucket" IS NULL) AND ("r2_key" IS NULL) AND ("size_bytes" IS NULL)) OR (("kind" = 'file'::"text") AND ("r2_bucket" IS NOT NULL) AND ("r2_key" IS NOT NULL)))),
    CONSTRAINT "drive_objects_visibility_check" CHECK (("visibility" = ANY (ARRAY['tenant'::"text", 'agent'::"text", 'user'::"text", 'public'::"text"])))
);


ALTER TABLE "public"."drive_objects" OWNER TO "postgres";


COMMENT ON COLUMN "public"."drive_objects"."ready_at" IS 'When the object first became status=ready (set once by trigger). Drive_watch high-water mark.';


CREATE TABLE IF NOT EXISTS "public"."embed_chain_members" (
    "chain_id" "text" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "email" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "tenant_id" "uuid" NOT NULL
);


ALTER TABLE "public"."embed_chain_members" OWNER TO "postgres";


COMMENT ON TABLE "public"."embed_chain_members" IS 'Per-person embed members. Identity = (tenant_id, email); chain_id groups users into a store (连锁店) and may change if a person moves stores.';


CREATE TABLE IF NOT EXISTS "public"."embed_tickets" (
    "id" "text" NOT NULL,
    "source" "text" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "consumed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."embed_tickets" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."embed_workspace_configs" (
    "tenant_id" "uuid" NOT NULL,
    "enabled" boolean DEFAULT false NOT NULL,
    "secret_envelope" "jsonb",
    "secret_generated_at" timestamp with time zone,
    "allowed_origins" "text"[] DEFAULT '{}'::"text"[] NOT NULL,
    "specialist_slugs" "text"[],
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."embed_workspace_configs" OWNER TO "postgres";


COMMENT ON TABLE "public"."embed_workspace_configs" IS 'Per-workspace team embed config (enable toggle, encrypted HMAC secret, framing origins, catalog override). Managed from Settings → Embed.';


CREATE TABLE IF NOT EXISTS "public"."feed_activity" (
    "tenant_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "revision" bigint DEFAULT 1 NOT NULL
);


ALTER TABLE "public"."feed_activity" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."feed_channel_members" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "channel_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "member_kind" "text" NOT NULL,
    "user_id" "uuid",
    "agent_slug" "text",
    "role" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "member_key" "text" GENERATED ALWAYS AS (COALESCE(("user_id")::"text", "agent_slug")) STORED,
    CONSTRAINT "feed_channel_members_kind_shape_ck" CHECK (((("member_kind" = 'user'::"text") AND ("user_id" IS NOT NULL) AND ("agent_slug" IS NULL)) OR (("member_kind" = 'agent'::"text") AND ("agent_slug" IS NOT NULL) AND ("user_id" IS NULL)))),
    CONSTRAINT "feed_channel_members_member_kind_check" CHECK (("member_kind" = ANY (ARRAY['user'::"text", 'agent'::"text"]))),
    CONSTRAINT "feed_channel_members_role_check" CHECK (("role" = ANY (ARRAY['manager'::"text", 'member'::"text"])))
);


ALTER TABLE "public"."feed_channel_members" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."feed_channel_seqs" (
    "channel_id" "uuid" NOT NULL,
    "last_seq" bigint NOT NULL
);


ALTER TABLE "public"."feed_channel_seqs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."feed_channels" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "slug" "text" NOT NULL,
    "name" "text" NOT NULL,
    "purpose" "text",
    "is_default" boolean DEFAULT false NOT NULL,
    "last_message_at" timestamp with time zone,
    "created_by" "uuid",
    "archived_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "visibility" "text" DEFAULT 'public'::"text" NOT NULL,
    "onboarding_owner_user_id" "uuid",
    "agent_engine" "text" DEFAULT 'turns'::"text" NOT NULL,
    CONSTRAINT "feed_channels_agent_engine_ck" CHECK (("agent_engine" = ANY (ARRAY['legacy'::"text", 'turns'::"text"]))),
    CONSTRAINT "feed_channels_default_public_ck" CHECK ((NOT ("is_default" AND ("visibility" <> 'public'::"text")))),
    CONSTRAINT "feed_channels_onboarding_private_ck" CHECK ((("onboarding_owner_user_id" IS NULL) OR (("visibility" = 'members'::"text") AND (NOT "is_default") AND ("created_by" = "onboarding_owner_user_id")))),
    CONSTRAINT "feed_channels_slug_format" CHECK (("slug" ~ '^[a-z0-9][a-z0-9-]{0,47}$'::"text")),
    CONSTRAINT "feed_channels_visibility_ck" CHECK (("visibility" = ANY (ARRAY['public'::"text", 'members'::"text"])))
);


ALTER TABLE "public"."feed_channels" OWNER TO "postgres";


COMMENT ON COLUMN "public"."feed_channels"."agent_engine" IS 'Which engine answers @-mentions here: legacy (background runs + reconcile) or turns (agent_turns + the agentos adapter).';


CREATE TABLE IF NOT EXISTS "public"."feed_events" (
    "channel_id" "uuid" NOT NULL,
    "seq" bigint NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "type" "text" NOT NULL,
    "message_id" "uuid",
    "turn_id" "uuid",
    "payload" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "feed_events_type_ck" CHECK (("type" = ANY (ARRAY['message.created'::"text", 'message.updated'::"text", 'message.deleted'::"text", 'turn.status'::"text"])))
);


ALTER TABLE "public"."feed_events" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."feed_notification_preferences" (
    "channel_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "mode" "text" DEFAULT 'mentions'::"text" NOT NULL,
    CONSTRAINT "feed_notification_preferences_mode_check" CHECK (("mode" = ANY (ARRAY['all'::"text", 'mentions'::"text", 'mute'::"text"])))
);


ALTER TABLE "public"."feed_notification_preferences" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."feed_read_state" (
    "channel_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "last_read_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "replies_read_before" timestamp with time zone
);


ALTER TABLE "public"."feed_read_state" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."feed_thread_read_state" (
    "parent_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "channel_id" "uuid" NOT NULL,
    "last_read_at" timestamp with time zone NOT NULL
);


ALTER TABLE "public"."feed_thread_read_state" OWNER TO "postgres";


COMMENT ON TABLE "public"."feed_thread_read_state" IS 'Per-reader reply cursors; group views never advance thread read state.';


CREATE TABLE IF NOT EXISTS "public"."file_share_reports" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "public_id" "text" NOT NULL,
    "reason" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "resolved_at" timestamp with time zone,
    CONSTRAINT "file_share_reports_public_id_check" CHECK (("public_id" ~ '^[A-Za-z0-9_-]{32}$'::"text")),
    CONSTRAINT "file_share_reports_reason_check" CHECK ((("char_length"("reason") >= 1) AND ("char_length"("reason") <= 2000)))
);


ALTER TABLE "public"."file_share_reports" OWNER TO "postgres";


COMMENT ON TABLE "public"."file_share_reports" IS 'Reports about public shared files; server only.';


CREATE TABLE IF NOT EXISTS "public"."global_catalog_items" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "slug" "text" NOT NULL,
    "kind" "text" NOT NULL,
    "version" "text" NOT NULL,
    "title" "text" NOT NULL,
    "description" "text" DEFAULT ''::"text" NOT NULL,
    "trust_tier" "text" DEFAULT 'community'::"text" NOT NULL,
    "manifest" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "r2_bucket" "text",
    "r2_key" "text",
    "package_url" "text",
    "sha256" "text",
    "runtime_min_version" "text",
    "disabled" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "global_catalog_items_check" CHECK (((("r2_bucket" IS NULL) AND ("r2_key" IS NULL)) OR (("r2_bucket" IS NOT NULL) AND ("r2_key" IS NOT NULL)))),
    CONSTRAINT "global_catalog_items_kind_check" CHECK (("kind" = ANY (ARRAY['skill'::"text", 'mcp_tool'::"text", 'runtime_tool'::"text"]))),
    CONSTRAINT "global_catalog_items_trust_tier_check" CHECK (("trust_tier" = ANY (ARRAY['official'::"text", 'verified'::"text", 'community'::"text", 'local'::"text"])))
);


ALTER TABLE "public"."global_catalog_items" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."inbox_notifications" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "kind" "text" NOT NULL,
    "payload" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "read_at" timestamp with time zone,
    "dismissed_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "subject_deleted_at" timestamp with time zone,
    CONSTRAINT "inbox_notifications_kind_check" CHECK (("kind" = ANY (ARRAY['drive_object_created'::"text", 'chat_session_shared'::"text", 'drive_folder_shared'::"text", 'task_mentioned'::"text", 'task_comment_created'::"text", 'agent_shared_workspace'::"text", 'agent_introduced'::"text", 'agent_member_granted'::"text", 'agent_cloned'::"text", 'specialist_updated'::"text", 'agent_question'::"text", 'project_comment_created'::"text", 'feed_message_created'::"text", 'model_fallback_engaged'::"text", 'agent_run_interrupted'::"text", 'agent_config_edited'::"text", 'agent_owner_changed'::"text", 'agent_deleted'::"text", 'line_quota_alert'::"text", 'lark_signin_ended'::"text", 'task_completed'::"text"])))
);


ALTER TABLE "public"."inbox_notifications" OWNER TO "postgres";


COMMENT ON COLUMN "public"."inbox_notifications"."subject_deleted_at" IS 'When the message/comment this notification points at was deleted. The row is kept so the recipient can reconcile it against the email they already received.';


CREATE TABLE IF NOT EXISTS "public"."line_followers" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "agent_slug" "text" NOT NULL,
    "line_user_id" "text" NOT NULL,
    "display_name" "text",
    "status" "text" DEFAULT 'active'::"text" NOT NULL,
    "followed_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_seen_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "line_followers_status_check" CHECK (("status" = ANY (ARRAY['active'::"text", 'blocked'::"text"])))
);


ALTER TABLE "public"."line_followers" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."line_pairing_codes" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "agent_slug" "text" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "code" "text" NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "claimed_at" timestamp with time zone,
    "claimed_line_user_id" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."line_pairing_codes" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."line_user_links" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "agent_slug" "text" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "line_user_id" "text" NOT NULL,
    "line_display_name" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."line_user_links" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."mac_cloud_link" (
    "id" boolean DEFAULT true NOT NULL,
    "mac_id" "text" NOT NULL,
    "token" "jsonb",
    "email" "text",
    "pending" "jsonb",
    "pending_expires_at" timestamp with time zone,
    "linked_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "mac_cloud_link_id_check" CHECK ("id"),
    CONSTRAINT "mac_cloud_link_mac_id_check" CHECK (("mac_id" ~ '^[A-Za-z0-9_-]{16,64}$'::"text"))
);


ALTER TABLE "public"."mac_cloud_link" OWNER TO "postgres";


COMMENT ON TABLE "public"."mac_cloud_link" IS 'Mac app only: the Agent OS Cloud account this Mac shares with (encrypted token); empty in the cloud; server only.';


CREATE TABLE IF NOT EXISTS "public"."mac_link_requests" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_code" "text" NOT NULL,
    "device_code_hash" "text" NOT NULL,
    "mac_id" "text" NOT NULL,
    "mac_name" "text" NOT NULL,
    "codes_sent" integer DEFAULT 0 NOT NULL,
    "approved_user_id" "uuid",
    "approved_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "expires_at" timestamp with time zone NOT NULL,
    "requester" "text",
    "approved_profile" "jsonb",
    CONSTRAINT "mac_link_requests_codes_sent_check" CHECK (("codes_sent" >= 0)),
    CONSTRAINT "mac_link_requests_device_code_hash_check" CHECK (("device_code_hash" ~ '^[0-9a-f]{64}$'::"text")),
    CONSTRAINT "mac_link_requests_mac_id_check" CHECK (("mac_id" ~ '^[A-Za-z0-9_-]{16,64}$'::"text")),
    CONSTRAINT "mac_link_requests_mac_name_check" CHECK ((("char_length"("mac_name") >= 1) AND ("char_length"("mac_name") <= 100))),
    CONSTRAINT "mac_link_requests_requester_check" CHECK ((("requester" IS NULL) OR ("requester" ~ '^[0-9a-f]{64}$'::"text"))),
    CONSTRAINT "mac_link_requests_user_code_check" CHECK (("user_code" ~ '^[A-HJ-NP-Z2-9]{8}$'::"text"))
);


ALTER TABLE "public"."mac_link_requests" OWNER TO "postgres";


COMMENT ON TABLE "public"."mac_link_requests" IS 'Pending Mac-to-account links (device code flow); server only.';


COMMENT ON COLUMN "public"."mac_link_requests"."requester" IS 'Keyed hash (HMAC-SHA256) of the network address that started the request, for the per-address limit. Null when unknown.';


CREATE TABLE IF NOT EXISTS "public"."mac_links" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "mac_id" "text" NOT NULL,
    "mac_name" "text" NOT NULL,
    "token_hash" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_used_at" timestamp with time zone,
    CONSTRAINT "mac_links_mac_id_check" CHECK (("mac_id" ~ '^[A-Za-z0-9_-]{16,64}$'::"text")),
    CONSTRAINT "mac_links_mac_name_check" CHECK ((("char_length"("mac_name") >= 1) AND ("char_length"("mac_name") <= 100))),
    CONSTRAINT "mac_links_token_hash_check" CHECK (("token_hash" ~ '^[0-9a-f]{64}$'::"text"))
);


ALTER TABLE "public"."mac_links" OWNER TO "postgres";


COMMENT ON TABLE "public"."mac_links" IS 'Macs linked to an Agent OS Cloud account for free sharing; token hashes only; server only.';


CREATE TABLE IF NOT EXISTS "public"."mac_remote_tunnels" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "user_id" "uuid" NOT NULL,
    "mac_id" "text" NOT NULL,
    "mac_name" "text" NOT NULL,
    "label" "text" NOT NULL,
    "tunnel_id" "uuid" NOT NULL,
    "dns_record_id" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "mac_remote_tunnels_dns_record_id_check" CHECK ((("dns_record_id" IS NULL) OR ("dns_record_id" ~ '^[0-9a-f]{32}$'::"text"))),
    CONSTRAINT "mac_remote_tunnels_label_check" CHECK (("label" ~ '^mac-[a-z0-9]{12}$'::"text")),
    CONSTRAINT "mac_remote_tunnels_mac_id_check" CHECK (("mac_id" ~ '^[A-Za-z0-9_-]{16,64}$'::"text")),
    CONSTRAINT "mac_remote_tunnels_mac_name_check" CHECK ((("char_length"("mac_name") >= 1) AND ("char_length"("mac_name") <= 100)))
);


ALTER TABLE "public"."mac_remote_tunnels" OWNER TO "postgres";


COMMENT ON TABLE "public"."mac_remote_tunnels" IS 'Macs reachable from other devices: their address label and Cloudflare tunnel; server only.';


CREATE TABLE IF NOT EXISTS "public"."member_onboardings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "locale" "text" DEFAULT 'ja'::"text" NOT NULL,
    "channel_id" "uuid",
    "project_id" "uuid",
    "agent_manager_slug" "text",
    "project_manager_slug" "text",
    "office_agent_slug" "text",
    "table_id" "text",
    "setup_state" "text" DEFAULT 'pending'::"text" NOT NULL,
    "step" "text" DEFAULT 'welcome'::"text" NOT NULL,
    "error_code" "text",
    "lease_until" timestamp with time zone,
    "lease_token" "uuid",
    "generation_request_id" "uuid",
    "generation_run_id" "uuid",
    "generation_state" "text" DEFAULT 'idle'::"text" NOT NULL,
    "generation_object_id" "uuid",
    "generation_error" "text",
    "generation_snapshot" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "member_onboardings_check" CHECK ((("agent_manager_slug" IS NULL) OR ("project_manager_slug" IS NULL) OR ("agent_manager_slug" <> "project_manager_slug"))),
    CONSTRAINT "member_onboardings_generation_state_check" CHECK (("generation_state" = ANY (ARRAY['idle'::"text", 'queued'::"text", 'running'::"text", 'ready'::"text", 'error'::"text"]))),
    CONSTRAINT "member_onboardings_locale_check" CHECK (("locale" = ANY (ARRAY['en'::"text", 'ja'::"text", 'zh-CN'::"text"]))),
    CONSTRAINT "member_onboardings_setup_state_check" CHECK (("setup_state" = ANY (ARRAY['pending'::"text", 'preparing'::"text", 'ready'::"text", 'error'::"text"]))),
    CONSTRAINT "member_onboardings_step_check" CHECK (("step" = ANY (ARRAY['welcome'::"text", 'office'::"text", 'project'::"text", 'workbook'::"text", 'completed'::"text", 'dismissed'::"text"])))
);


ALTER TABLE "public"."member_onboardings" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."member_presence" (
    "tenant_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "last_seen_at" timestamp with time zone NOT NULL
);


ALTER TABLE "public"."member_presence" OWNER TO "postgres";


COMMENT ON TABLE "public"."member_presence" IS 'Latest accepted presence heartbeat per agent computer member. Online = last_seen_at within 90 seconds of the database clock. Service-role only; activity metadata — never expose as "last seen" or copy to analytics.';


CREATE TABLE IF NOT EXISTS "public"."observability_archive_partitions" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "domain" "text" NOT NULL,
    "day" "date" NOT NULL,
    "r2_key" "text" NOT NULL,
    "bytes" bigint NOT NULL,
    "rows" bigint NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."observability_archive_partitions" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."observability_daily_usage" (
    "tenant_id" "uuid" NOT NULL,
    "day" "date" NOT NULL,
    "agent_slug" "text" DEFAULT ''::"text" NOT NULL,
    "source" "text" DEFAULT 'hot'::"text" NOT NULL,
    "input_tokens" bigint DEFAULT 0 NOT NULL,
    "output_tokens" bigint DEFAULT 0 NOT NULL,
    "runs" integer DEFAULT 0 NOT NULL,
    "error_runs" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "observability_daily_usage_source_check" CHECK (("source" = ANY (ARRAY['hot'::"text", 'recovered'::"text"])))
);


ALTER TABLE "public"."observability_daily_usage" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."org_chart_layouts" (
    "tenant_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "offsets" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."org_chart_layouts" OWNER TO "postgres";


COMMENT ON TABLE "public"."org_chart_layouts" IS 'Per-member org-chart card arrangement (drag offsets keyed by card key). Cosmetic view state; each member sees only their own.';


CREATE TABLE IF NOT EXISTS "public"."pending_approvals" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "agent_id" "uuid",
    "kind" "text" NOT NULL,
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "risk" "text",
    "resource" "text",
    "diff_preview" "text",
    "requester" "text",
    "decider" "uuid",
    "requested_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "decided_at" timestamp with time zone,
    "expires_at" timestamp with time zone,
    "session_id" "uuid",
    "run_id" "text",
    "tool_call_id" "text",
    CONSTRAINT "pending_approvals_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'approved'::"text", 'denied'::"text", 'expired'::"text"])))
);


ALTER TABLE "public"."pending_approvals" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."project_members" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "project_id" "uuid" NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "member_kind" "text" NOT NULL,
    "user_id" "uuid",
    "agent_slug" "text",
    "role" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "member_key" "text" GENERATED ALWAYS AS (COALESCE(("user_id")::"text", "agent_slug")) STORED,
    CONSTRAINT "project_members_kind_shape_ck" CHECK (((("member_kind" = 'user'::"text") AND ("user_id" IS NOT NULL) AND ("agent_slug" IS NULL)) OR (("member_kind" = 'agent'::"text") AND ("agent_slug" IS NOT NULL) AND ("user_id" IS NULL)))),
    CONSTRAINT "project_members_member_kind_check" CHECK (("member_kind" = ANY (ARRAY['user'::"text", 'agent'::"text"]))),
    CONSTRAINT "project_members_role_check" CHECK (("role" = ANY (ARRAY['viewer'::"text", 'contributor'::"text", 'owner'::"text"])))
);


ALTER TABLE "public"."project_members" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."project_page_publications" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "project_id" "uuid" NOT NULL,
    "path" "text" NOT NULL,
    "public_id" "text" NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."project_page_publications" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."project_topics" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "project_id" "uuid" NOT NULL,
    "slug" "text" NOT NULL,
    "name" "text" NOT NULL,
    "purpose" "text",
    "is_default" boolean DEFAULT false NOT NULL,
    "last_message_at" timestamp with time zone,
    "created_by" "uuid",
    "archived_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "project_topics_slug_format" CHECK (("slug" ~ '^[a-z0-9][a-z0-9-]{0,47}$'::"text"))
);


ALTER TABLE "public"."project_topics" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."runtime_email_sends" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "agent_slug" "text",
    "recipients" "jsonb" NOT NULL,
    "recipient_count" integer NOT NULL,
    "subject" "text" NOT NULL,
    "provider_message_id" "text" DEFAULT ''::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."runtime_email_sends" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."runtime_images" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "version" "text" NOT NULL,
    "image_ref" "text" NOT NULL,
    "digest" "text",
    "git_sha" "text",
    "channel" "text" DEFAULT 'stable'::"text" NOT NULL,
    "is_latest" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "rollout_stage" "text" DEFAULT 'fleet'::"text" NOT NULL,
    "rollout_stage_at" timestamp with time zone,
    CONSTRAINT "runtime_images_rollout_stage_check" CHECK (("rollout_stage" = ANY (ARRAY['canary'::"text", 'fleet'::"text", 'halted'::"text"])))
);


ALTER TABLE "public"."runtime_images" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."runtime_line_notifies" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "agent_slug" "text",
    "recipient_user_id" "uuid",
    "recipient_line_user_id" "text" NOT NULL,
    "text_length" integer DEFAULT 0 NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL
);


ALTER TABLE "public"."runtime_line_notifies" OWNER TO "postgres";


COMMENT ON COLUMN "public"."runtime_line_notifies"."recipient_user_id" IS 'Workspace member targeted by line_notify; null when the recipient is an Official Account follower with no workspace account (line_push).';


CREATE TABLE IF NOT EXISTS "public"."runtime_tool_installs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "tool_key" "text" NOT NULL,
    "status" "text" DEFAULT 'running'::"text" NOT NULL,
    "stage" "text",
    "started_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "last_heartbeat_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "completed_at" timestamp with time zone,
    "last_error" "text",
    "started_by" "uuid",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "runtime_tool_installs_status_check" CHECK (("status" = ANY (ARRAY['running'::"text", 'succeeded'::"text", 'failed'::"text", 'cancelled'::"text"])))
);


ALTER TABLE "public"."runtime_tool_installs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."slack_config_tokens" (
    "id" integer DEFAULT 1 NOT NULL,
    "access_token" "text",
    "access_token_expires_at" timestamp with time zone,
    "refresh_token" "text" NOT NULL,
    "rotated_at" timestamp with time zone,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "slack_config_tokens_id_check" CHECK (("id" = 1))
);


ALTER TABLE "public"."slack_config_tokens" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."specialist_setup_projects" (
    "tenant_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "project_id" "uuid" NOT NULL,
    "revision" "text" NOT NULL
);


ALTER TABLE "public"."specialist_setup_projects" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."task_projects" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "name" "text" NOT NULL,
    "description" "text",
    "color" "text",
    "archived_at" timestamp with time zone,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "search_mode" "text",
    "always_on" boolean DEFAULT false NOT NULL,
    "icon" "text",
    "agent_engine" "text" DEFAULT 'turns'::"text" NOT NULL,
    CONSTRAINT "task_projects_agent_engine_ck" CHECK (("agent_engine" = ANY (ARRAY['legacy'::"text", 'turns'::"text"]))),
    CONSTRAINT "task_projects_search_mode_ck" CHECK ((("search_mode" IS NULL) OR ("search_mode" = ANY (ARRAY['lexical'::"text", 'semantic'::"text", 'hybrid'::"text"]))))
);


ALTER TABLE "public"."task_projects" OWNER TO "postgres";


COMMENT ON COLUMN "public"."task_projects"."agent_engine" IS 'Which engine answers @-mentions in this project''s discussions and tickets: legacy or turns.';


CREATE TABLE IF NOT EXISTS "public"."task_ticket_assignees" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "ticket_id" "uuid" NOT NULL,
    "assignee_type" "text" NOT NULL,
    "user_id" "uuid",
    "agent_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "task_ticket_assignees_assignee_type_check" CHECK (("assignee_type" = ANY (ARRAY['user'::"text", 'agent'::"text"]))),
    CONSTRAINT "task_ticket_assignees_target_ck" CHECK (((("assignee_type" = 'user'::"text") AND ("user_id" IS NOT NULL) AND ("agent_id" IS NULL)) OR (("assignee_type" = 'agent'::"text") AND ("agent_id" IS NOT NULL) AND ("user_id" IS NULL))))
);


ALTER TABLE "public"."task_ticket_assignees" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."task_tickets" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "title" "text" NOT NULL,
    "description" "text",
    "status" "text" DEFAULT 'backlog'::"text" NOT NULL,
    "priority" "text" DEFAULT 'medium'::"text" NOT NULL,
    "assignee_type" "text" DEFAULT 'user'::"text" NOT NULL,
    "assignee_user_id" "uuid",
    "assignee_agent_id" "uuid",
    "created_by" "uuid",
    "start_at" timestamp with time zone,
    "run_status" "text",
    "last_run_at" timestamp with time zone,
    "last_run_error" "text",
    "linked_session_id" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "cron" "text",
    "trigger_kind" "text" DEFAULT 'schedule'::"text" NOT NULL,
    "watch_folder_id" "uuid",
    "watch_last_seen_at" timestamp with time zone,
    "project_id" "uuid",
    "agent_engine" "text" DEFAULT 'turns'::"text" NOT NULL,
    "result_target" "jsonb",
    CONSTRAINT "task_tickets_agent_assignee_ck" CHECK (((("assignee_type" = 'user'::"text") AND ("assignee_agent_id" IS NULL)) OR (("assignee_type" = 'agent'::"text") AND ("assignee_agent_id" IS NOT NULL)))),
    CONSTRAINT "task_tickets_agent_engine_ck" CHECK (("agent_engine" = ANY (ARRAY['legacy'::"text", 'turns'::"text"]))),
    CONSTRAINT "task_tickets_assignee_type_check" CHECK (("assignee_type" = ANY (ARRAY['user'::"text", 'agent'::"text"]))),
    CONSTRAINT "task_tickets_drive_watch_ck" CHECK ((("trigger_kind" = 'schedule'::"text") OR (("trigger_kind" = 'drive_watch'::"text") AND ("watch_folder_id" IS NOT NULL) AND ("assignee_type" = 'agent'::"text") AND ("assignee_agent_id" IS NOT NULL)))),
    CONSTRAINT "task_tickets_priority_check" CHECK (("priority" = ANY (ARRAY['low'::"text", 'medium'::"text", 'high'::"text", 'urgent'::"text"]))),
    CONSTRAINT "task_tickets_result_target_shape" CHECK ((("result_target" IS NULL) OR (("jsonb_typeof"("result_target") = 'object'::"text") AND ("result_target" ? 'kind'::"text")))),
    CONSTRAINT "task_tickets_run_status_check" CHECK ((("run_status" IS NULL) OR ("run_status" = ANY (ARRAY['pending'::"text", 'running'::"text", 'succeeded'::"text", 'failed'::"text", 'skipped'::"text"])))),
    CONSTRAINT "task_tickets_status_check" CHECK (("status" = ANY (ARRAY['backlog'::"text", 'in_progress'::"text", 'done'::"text"]))),
    CONSTRAINT "task_tickets_trigger_kind_check" CHECK (("trigger_kind" = ANY (ARRAY['schedule'::"text", 'drive_watch'::"text"])))
);


ALTER TABLE "public"."task_tickets" OWNER TO "postgres";


COMMENT ON COLUMN "public"."task_tickets"."cron" IS 'Standard 5-field cron expression for recurring runs. NULL = one-shot.';


COMMENT ON COLUMN "public"."task_tickets"."trigger_kind" IS 'Source of automatic agent runs: schedule (start_at/cron) or drive_watch (new files in watch_folder_id).';


COMMENT ON COLUMN "public"."task_tickets"."watch_folder_id" IS 'For drive_watch tickets: the folder to monitor.';


COMMENT ON COLUMN "public"."task_tickets"."watch_last_seen_at" IS 'High-water mark for drive_watch: only files created after this timestamp trigger a run.';


COMMENT ON COLUMN "public"."task_tickets"."agent_engine" IS 'Which engine answers @-mentions in this ticket''s discussion: turns only while its project (if any) is on turns too.';


COMMENT ON COLUMN "public"."task_tickets"."result_target" IS 'Where the result of a run is also posted. Null = the task only. {"kind":"project","project_id":uuid} = that Project''s chat. No foreign key: validated on write and on every post (src/lib/tasks/result-target.ts).';


CREATE TABLE IF NOT EXISTS "public"."tenant_catalog_installs" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "catalog_item_id" "uuid" NOT NULL,
    "installed_version" "text",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "installed_at" timestamp with time zone,
    "last_error" "text",
    "runtime_ref" "text",
    "mcp_client_id" "text",
    "metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "tenant_catalog_installs_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'running'::"text", 'success'::"text", 'failed'::"text", 'uninstalled'::"text"])))
);


ALTER TABLE "public"."tenant_catalog_installs" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tenant_health" (
    "tenant_id" "uuid" NOT NULL,
    "gateway_health" "text",
    "last_checked_at" timestamp with time zone,
    "last_runtime_heartbeat_at" timestamp with time zone,
    "last_awake_at" timestamp with time zone,
    "resume_latency_ms" integer,
    "storage_usage_bytes" bigint,
    "last_error" "text",
    "runtime_state" "text",
    CONSTRAINT "tenant_health_gateway_health_check" CHECK (("gateway_health" = ANY (ARRAY['ok'::"text", 'degraded'::"text", 'down'::"text", 'unknown'::"text"]))),
    CONSTRAINT "tenant_health_runtime_state_check" CHECK (("runtime_state" = ANY (ARRAY['cold'::"text", 'warm'::"text", 'running'::"text"])))
);


ALTER TABLE "public"."tenant_health" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tenant_invitations" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "email" "public"."citext" NOT NULL,
    "role" "text" DEFAULT 'member'::"text" NOT NULL,
    "token" "text" NOT NULL,
    "invited_by" "uuid",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "expires_at" timestamp with time zone DEFAULT ("now"() + '7 days'::interval) NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "accepted_at" timestamp with time zone,
    "accepted_by" "uuid",
    CONSTRAINT "tenant_invitations_role_check" CHECK (("role" = ANY (ARRAY['admin'::"text", 'member'::"text"]))),
    CONSTRAINT "tenant_invitations_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'accepted'::"text", 'revoked'::"text", 'expired'::"text"])))
);


ALTER TABLE "public"."tenant_invitations" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tenant_llm_oauth_creds" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "provider" "text" DEFAULT 'codex'::"text" NOT NULL,
    "oauth_data_enc" "jsonb",
    "account_id" "text",
    "account_email" "text",
    "plan_type" "text",
    "status" "text" DEFAULT 'pending'::"text" NOT NULL,
    "error" "text",
    "pairing_code" "text",
    "pairing_expires_at" timestamp with time zone,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "owner_user_id" "uuid",
    "agent_id" "uuid",
    "connected_by_user_id" "uuid",
    "google_oauth_pending" "jsonb",
    CONSTRAINT "tenant_llm_oauth_creds_provider_check" CHECK (("provider" = ANY (ARRAY['codex'::"text", 'freee'::"text", 'gbp'::"text", 'gws'::"text", 'funfo-pos'::"text", 'github'::"text", 'claude-code'::"text", 'google-ads'::"text", 'google-ads-client'::"text", 'linkedin'::"text", 'youtube'::"text", 'tiktok'::"text", 'mf-expense'::"text", 'gws-client'::"text", 'google-analytics'::"text"]))),
    CONSTRAINT "tenant_llm_oauth_creds_status_check" CHECK (("status" = ANY (ARRAY['pending'::"text", 'active'::"text", 'error'::"text"])))
);


ALTER TABLE "public"."tenant_llm_oauth_creds" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tenant_members" (
    "tenant_id" "uuid" NOT NULL,
    "user_id" "uuid" NOT NULL,
    "role" "text" DEFAULT 'member'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "tenant_members_role_check" CHECK (("role" = ANY (ARRAY['owner'::"text", 'admin'::"text", 'member'::"text"])))
);


ALTER TABLE "public"."tenant_members" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tenant_snapshots" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "r2_key" "text" NOT NULL,
    "size_bytes" bigint,
    "scope" "text" DEFAULT 'tenant'::"text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "tenant_snapshots_scope_check" CHECK (("scope" = ANY (ARRAY['tenant'::"text", 'per_agent'::"text"])))
);


ALTER TABLE "public"."tenant_snapshots" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tenants" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "slug" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "name" "text" DEFAULT ''::"text" NOT NULL,
    "drive_storage_cap_gb" integer DEFAULT 50 NOT NULL,
    "codex_fallback_model" "text",
    "fleet_canary" boolean DEFAULT false NOT NULL,
    "edition" "text" DEFAULT 'team'::"text" NOT NULL,
    "seed_model_provider" "text",
    CONSTRAINT "tenants_edition_check" CHECK (("edition" = ANY (ARRAY['team'::"text", 'personal'::"text"]))),
    CONSTRAINT "tenants_seed_model_provider_ck" CHECK ((("seed_model_provider" IS NULL) OR ("seed_model_provider" = 'anthropic'::"text")))
);


ALTER TABLE "public"."tenants" OWNER TO "postgres";


COMMENT ON COLUMN "public"."tenants"."edition" IS 'team (default) or personal. A personal agent computer has one member, and its coding tools sign in on the agent computer itself (src/lib/personal-computer.ts).';


COMMENT ON COLUMN "public"."tenants"."seed_model_provider" IS 'The provider this agent computer''s seeded agents run on when it is not OpenAI. Null: OpenAI (or a connected ChatGPT subscription).';


CREATE TABLE IF NOT EXISTS "public"."tiktok_post_forms" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "input" "jsonb" NOT NULL,
    "account_open_id" "text" NOT NULL,
    "video_sha256" "text" NOT NULL,
    "status" "text" DEFAULT 'ready'::"text" NOT NULL,
    "result" "jsonb",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "submitted_by" "uuid",
    CONSTRAINT "tiktok_post_forms_status_check" CHECK (("status" = ANY (ARRAY['ready'::"text", 'posting'::"text", 'complete'::"text", 'failed'::"text"]))),
    CONSTRAINT "tiktok_post_forms_video_sha256_check" CHECK (("video_sha256" ~ '^[0-9a-f]{64}$'::"text"))
);


ALTER TABLE "public"."tiktok_post_forms" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."tiktok_post_settings" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "agent_id" "uuid" NOT NULL,
    "approval_id" "uuid" NOT NULL,
    "post_key" "text" NOT NULL,
    "settings" "jsonb" NOT NULL,
    "created_by" "uuid",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "tiktok_post_settings_post_key_check" CHECK (("post_key" ~ '^[0-9a-f]{64}$'::"text"))
);


ALTER TABLE "public"."tiktok_post_settings" OWNER TO "postgres";


COMMENT ON TABLE "public"."tiktok_post_settings" IS 'What a person chose on the TikTok posting screen (the tiktok_post approval card) for one approval; handed to the tool once, when that approval is approved.';


CREATE TABLE IF NOT EXISTS "public"."usage_rollups" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "agent_id" "uuid",
    "window_start" timestamp with time zone NOT NULL,
    "window_end" timestamp with time zone NOT NULL,
    "tokens_in" bigint,
    "tokens_out" bigint,
    "tool_calls" integer,
    "estimated_cost_cents" integer
);


ALTER TABLE "public"."usage_rollups" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."workspace_file_publications" (
    "id" "uuid" DEFAULT "gen_random_uuid"() NOT NULL,
    "tenant_id" "uuid" NOT NULL,
    "owner_user_id" "uuid" NOT NULL,
    "agent_slug" "text" NOT NULL,
    "path" "text" NOT NULL,
    "public_id" "text" NOT NULL,
    "filename" "text" NOT NULL,
    "mime_type" "text" NOT NULL,
    "size_bytes" bigint NOT NULL,
    "r2_key" "text" NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "workspace_file_publications_path_check" CHECK ((("octet_length"("path") >= 1) AND ("octet_length"("path") <= 2048))),
    CONSTRAINT "workspace_file_publications_public_id_check" CHECK (("public_id" ~ '^[A-Za-z0-9_-]{32}$'::"text")),
    CONSTRAINT "workspace_file_publications_size_bytes_check" CHECK ((("size_bytes" >= 0) AND ("size_bytes" <= 26214400)))
);


ALTER TABLE "public"."workspace_file_publications" OWNER TO "postgres";


COMMENT ON TABLE "public"."workspace_file_publications" IS 'Public snapshots of user-owned files; capability checks and writes via server only.';


CREATE TABLE IF NOT EXISTS "public"."workspace_runtime_secrets" (
    "tenant_id" "uuid" NOT NULL,
    "runtime_auth_secret" "text",
    "webhook_secret" "text",
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "llm_proxy_token_generation" integer DEFAULT 0 NOT NULL
);


ALTER TABLE "public"."workspace_runtime_secrets" OWNER TO "postgres";


CREATE TABLE IF NOT EXISTS "public"."workspace_runtimes" (
    "tenant_id" "uuid" NOT NULL,
    "baseline_checkpoint" "text",
    "webhook_secret" "text",
    "desired_state" "text" DEFAULT 'running'::"text" NOT NULL,
    "status" "text" DEFAULT 'provisioning'::"text" NOT NULL,
    "region" "text",
    "burn_cap_cents" integer,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "runtime_update_status" "text" DEFAULT 'idle'::"text" NOT NULL,
    "runtime_update_started_at" timestamp with time zone,
    "runtime_update_finished_at" timestamp with time zone,
    "runtime_update_error" "text",
    "runtime_provider" "text" NOT NULL,
    "provider_runtime_id" "text",
    "runtime_url" "text",
    "runtime_auth_secret" "text",
    "provider_metadata" "jsonb" DEFAULT '{}'::"jsonb" NOT NULL,
    "last_active_at" timestamp with time zone,
    "sleeping" boolean DEFAULT false NOT NULL,
    "runtime_image_ref" "text",
    "runtime_image_digest" "text",
    "runtime_image_deployed_at" timestamp with time zone,
    "auto_sleep_enabled" boolean DEFAULT true NOT NULL,
    "task_dispatcher_at" timestamp with time zone,
    "image_pinned" boolean DEFAULT false NOT NULL,
    "runtime_image_prev_ref" "text",
    "log_retention_days" integer DEFAULT 30,
    "last_log_sweep_at" timestamp with time zone,
    "observability_retention_days" integer,
    "last_observability_sweep_at" timestamp with time zone,
    "auto_sleep_schedule" "jsonb",
    "auto_update_window" "jsonb",
    CONSTRAINT "workspace_runtimes_auto_sleep_schedule_object" CHECK ((("auto_sleep_schedule" IS NULL) OR ("jsonb_typeof"("auto_sleep_schedule") = 'object'::"text"))),
    CONSTRAINT "workspace_runtimes_auto_update_window_object" CHECK ((("auto_update_window" IS NULL) OR ("jsonb_typeof"("auto_update_window") = 'object'::"text"))),
    CONSTRAINT "workspace_runtimes_desired_state_check" CHECK (("desired_state" = ANY (ARRAY['running'::"text", 'suspended'::"text", 'killed'::"text"]))),
    CONSTRAINT "workspace_runtimes_log_retention_days_check" CHECK ((("log_retention_days" IS NULL) OR (("log_retention_days" >= 1) AND ("log_retention_days" <= 3650)))),
    CONSTRAINT "workspace_runtimes_observability_retention_days_check" CHECK ((("observability_retention_days" IS NULL) OR (("observability_retention_days" >= 1) AND ("observability_retention_days" <= 90)))),
    CONSTRAINT "workspace_runtimes_runtime_provider_shape" CHECK (("runtime_provider" ~ '^[a-z][a-z0-9-]{0,39}$'::"text")),
    CONSTRAINT "workspace_runtimes_runtime_update_status_check" CHECK (("runtime_update_status" = ANY (ARRAY['idle'::"text", 'running'::"text", 'success'::"text", 'failed'::"text"]))),
    CONSTRAINT "workspace_runtimes_status_check" CHECK (("status" = ANY (ARRAY['provisioning'::"text", 'active'::"text", 'failed'::"text"])))
);


ALTER TABLE "public"."workspace_runtimes" OWNER TO "postgres";


COMMENT ON COLUMN "public"."workspace_runtimes"."last_active_at" IS 'Last control-plane→runtime request time (throttled). Drives the idle sweep.';


COMMENT ON COLUMN "public"."workspace_runtimes"."sleeping" IS 'True when the runtime has been scaled to zero by the idle sweep; cleared on wake.';


COMMENT ON COLUMN "public"."workspace_runtimes"."auto_sleep_enabled" IS 'When true (default) the idle sweep may scale this runtime to zero after the idle window. When false the workspace is pinned always-on: never auto-slept, and reconciled back up to one instance if it drifts to zero.';


COMMENT ON COLUMN "public"."workspace_runtimes"."log_retention_days" IS 'Days of background-run event logs kept on the volume before the daily sweep archives them to R2. Null disables archiving entirely.';


COMMENT ON COLUMN "public"."workspace_runtimes"."observability_retention_days" IS 'Days of observability events kept in the runtime DuckDB before the daily sweep archives them to Parquet on R2. Null follows the fleet default (OBSERVABILITY_RETENTION_DAYS). Capped at 90: the hot store size is what the 512 MiB DuckDB budget has to hold.';


COMMENT ON COLUMN "public"."workspace_runtimes"."last_observability_sweep_at" IS 'When the observability retention sweep last completed for this workspace. NULL = never swept (sorts first). Only stamped when the runtime was reachable and its backlog fully drained, so an asleep or capped pass stays immediately eligible.';


COMMENT ON COLUMN "public"."workspace_runtimes"."auto_sleep_schedule" IS 'Optional keep-awake window: {timeZone: IANA zone, days: ISO weekdays 1..7, allDay: boolean, startTime: HH:mm, endTime: HH:mm}. Outside the window normal idle sleep applies. auto_sleep_enabled=false overrides the schedule.';


COMMENT ON COLUMN "public"."workspace_runtimes"."auto_update_window" IS 'Optional hours for automatic update restarts: {timeZone: IANA zone, startTime: HH:mm, endTime: HH:mm}, at least one hour, may run past midnight. The fleet rollout restarts an awake computer only inside it; a sleeping computer is staged at any hour; manual updates ignore it. Null = any time.';


CREATE TABLE IF NOT EXISTS "public"."workspace_skills" (
    "tenant_id" "uuid" NOT NULL,
    "skill_id" "text" NOT NULL,
    "name" "text" DEFAULT ''::"text" NOT NULL,
    "description" "text",
    "source" "text" DEFAULT 'unknown'::"text" NOT NULL,
    "created_by_user_id" "uuid",
    "created_by_agent_slug" "text",
    "updated_by_user_id" "uuid",
    "updated_by_agent_slug" "text",
    "active_version_number" integer,
    "version_count" integer,
    "is_default" boolean DEFAULT false NOT NULL,
    "created_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    "updated_at" timestamp with time zone DEFAULT "now"() NOT NULL,
    CONSTRAINT "workspace_skills_source_check" CHECK (("source" = ANY (ARRAY['chat'::"text", 'upload'::"text", 'default'::"text", 'import'::"text", 'unknown'::"text"])))
);


ALTER TABLE "public"."workspace_skills" OWNER TO "postgres";


COMMENT ON TABLE "public"."workspace_skills" IS 'Control-plane index/mirror of the tenant runtime skill library: provenance + list metadata. Runtime editor.skill stays the content source of truth.';


ALTER TABLE ONLY "public"."agent_events" ALTER COLUMN "cursor" SET DEFAULT "nextval"('"public"."agent_events_cursor_seq"'::"regclass");


ALTER TABLE ONLY "public"."tenants"
    ADD CONSTRAINT "tenants_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."tenants"
    ADD CONSTRAINT "tenants_slug_key" UNIQUE ("slug");


ALTER TABLE ONLY "public"."tenant_members"
    ADD CONSTRAINT "tenant_members_pkey" PRIMARY KEY ("tenant_id", "user_id");


CREATE INDEX "tenant_members_user_id_idx" ON "public"."tenant_members" USING "btree" ("user_id");


ALTER TABLE ONLY "public"."agents"
    ADD CONSTRAINT "agents_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."agents"
    ADD CONSTRAINT "agents_tenant_id_slug_key" UNIQUE ("tenant_id", "slug");


CREATE INDEX "agents_tenant_id_idx" ON "public"."agents" USING "btree" ("tenant_id");


ALTER TABLE ONLY "public"."chat_sessions"
    ADD CONSTRAINT "chat_sessions_pkey" PRIMARY KEY ("id");


CREATE INDEX "chat_sessions_agent_id_idx" ON "public"."chat_sessions" USING "btree" ("agent_id");


CREATE INDEX "chat_sessions_user_id_idx" ON "public"."chat_sessions" USING "btree" ("user_id");


ALTER TABLE ONLY "public"."drive_objects"
    ADD CONSTRAINT "drive_objects_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."drive_objects"
    ADD CONSTRAINT "drive_objects_r2_bucket_r2_key_key" UNIQUE ("r2_bucket", "r2_key");


CREATE INDEX "drive_objects_tenant_idx" ON "public"."drive_objects" USING "btree" ("tenant_id");


ALTER TABLE ONLY "public"."tenant_snapshots"
    ADD CONSTRAINT "tenant_snapshots_pkey" PRIMARY KEY ("id");


CREATE INDEX "tenant_snapshots_tenant_created_idx" ON "public"."tenant_snapshots" USING "btree" ("tenant_id", "created_at" DESC);


ALTER TABLE ONLY "public"."tenant_health"
    ADD CONSTRAINT "tenant_health_pkey" PRIMARY KEY ("tenant_id");


ALTER TABLE ONLY "public"."pending_approvals"
    ADD CONSTRAINT "pending_approvals_pkey" PRIMARY KEY ("id");


CREATE INDEX "pending_approvals_tenant_status_idx" ON "public"."pending_approvals" USING "btree" ("tenant_id", "status");


ALTER TABLE ONLY "public"."agent_events"
    ADD CONSTRAINT "agent_events_pkey" PRIMARY KEY ("id");


CREATE INDEX "agent_events_tenant_time_idx" ON "public"."agent_events" USING "btree" ("tenant_id", "occurred_at" DESC);


CREATE INDEX "agent_events_cursor_idx" ON "public"."agent_events" USING "btree" ("cursor");


ALTER TABLE ONLY "public"."usage_rollups"
    ADD CONSTRAINT "usage_rollups_pkey" PRIMARY KEY ("id");


CREATE INDEX "usage_rollups_tenant_window_idx" ON "public"."usage_rollups" USING "btree" ("tenant_id", "window_start" DESC);


CREATE INDEX "chat_sessions_user_pinned_at_idx" ON "public"."chat_sessions" USING "btree" ("user_id", "pinned_at" DESC NULLS LAST) WHERE ("pinned_at" IS NOT NULL);


CREATE INDEX "pending_approvals_session_idx" ON "public"."pending_approvals" USING "btree" ("session_id") WHERE ("session_id" IS NOT NULL);


CREATE INDEX "pending_approvals_run_tool_idx" ON "public"."pending_approvals" USING "btree" ("run_id", "tool_call_id") WHERE (("run_id" IS NOT NULL) AND ("tool_call_id" IS NOT NULL));


ALTER TABLE ONLY "public"."global_catalog_items"
    ADD CONSTRAINT "global_catalog_items_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."global_catalog_items"
    ADD CONSTRAINT "global_catalog_items_slug_version_key" UNIQUE ("slug", "version");


CREATE INDEX "global_catalog_items_slug_idx" ON "public"."global_catalog_items" USING "btree" ("slug");


CREATE INDEX "global_catalog_items_kind_disabled_idx" ON "public"."global_catalog_items" USING "btree" ("kind", "disabled");


ALTER TABLE ONLY "public"."tenant_catalog_installs"
    ADD CONSTRAINT "tenant_catalog_installs_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."tenant_catalog_installs"
    ADD CONSTRAINT "tenant_catalog_installs_tenant_id_catalog_item_id_key" UNIQUE ("tenant_id", "catalog_item_id");


CREATE INDEX "tenant_catalog_installs_tenant_status_idx" ON "public"."tenant_catalog_installs" USING "btree" ("tenant_id", "status");


CREATE INDEX "agent_events_tenant_kind_time_idx" ON "public"."agent_events" USING "btree" ("tenant_id", "kind", "occurred_at" DESC);


CREATE INDEX "agent_events_tenant_channel_time_idx" ON "public"."agent_events" USING "btree" ("tenant_id", "channel", "occurred_at" DESC) WHERE ("channel" IS NOT NULL);


CREATE INDEX "agent_events_lark_message_idx" ON "public"."agent_events" USING "btree" ("tenant_id", "external_message_id", "occurred_at" DESC) WHERE ("external_message_id" IS NOT NULL);


CREATE INDEX "agent_events_approval_idx" ON "public"."agent_events" USING "btree" ("tenant_id", "approval_id", "occurred_at" DESC) WHERE ("approval_id" IS NOT NULL);


CREATE INDEX "drive_objects_parent_idx" ON "public"."drive_objects" USING "btree" ("tenant_id", "parent_id", "trashed_at");


CREATE INDEX "drive_objects_trash_idx" ON "public"."drive_objects" USING "btree" ("tenant_id", "trashed_at") WHERE ("trashed_at" IS NOT NULL);


ALTER TABLE ONLY "public"."tenant_invitations"
    ADD CONSTRAINT "tenant_invitations_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."tenant_invitations"
    ADD CONSTRAINT "tenant_invitations_token_key" UNIQUE ("token");


CREATE INDEX "tenant_invitations_tenant_id_idx" ON "public"."tenant_invitations" USING "btree" ("tenant_id");


CREATE INDEX "tenant_invitations_email_idx" ON "public"."tenant_invitations" USING "btree" ("email");


CREATE UNIQUE INDEX "tenant_invitations_tenant_email_pending_unique" ON "public"."tenant_invitations" USING "btree" ("tenant_id", "email") WHERE ("status" = 'pending'::"text");


ALTER TABLE ONLY "public"."task_tickets"
    ADD CONSTRAINT "task_tickets_pkey" PRIMARY KEY ("id");


CREATE INDEX "task_tickets_tenant_status_updated_idx" ON "public"."task_tickets" USING "btree" ("tenant_id", "status", "updated_at" DESC);


CREATE INDEX "task_tickets_tenant_start_idx" ON "public"."task_tickets" USING "btree" ("tenant_id", "start_at") WHERE ("start_at" IS NOT NULL);


CREATE INDEX "task_tickets_due_agent_pending_idx" ON "public"."task_tickets" USING "btree" ("tenant_id", "start_at") WHERE (("assignee_type" = 'agent'::"text") AND ("run_status" = 'pending'::"text") AND ("start_at" IS NOT NULL));


ALTER TABLE ONLY "public"."task_comments"
    ADD CONSTRAINT "task_comments_pkey" PRIMARY KEY ("id");


CREATE INDEX "task_comments_ticket_idx" ON "public"."task_comments" USING "btree" ("ticket_id", "created_at" DESC);


CREATE INDEX "task_tickets_drive_watch_pending_idx" ON "public"."task_tickets" USING "btree" ("tenant_id", "watch_last_seen_at") WHERE (("trigger_kind" = 'drive_watch'::"text") AND ("run_status" = 'pending'::"text"));


ALTER TABLE ONLY "public"."task_ticket_assignees"
    ADD CONSTRAINT "task_ticket_assignees_pkey" PRIMARY KEY ("id");


CREATE INDEX "task_ticket_assignees_ticket_idx" ON "public"."task_ticket_assignees" USING "btree" ("ticket_id", "created_at");


CREATE UNIQUE INDEX "task_ticket_assignees_ticket_user_uidx" ON "public"."task_ticket_assignees" USING "btree" ("ticket_id", "user_id") WHERE ("user_id" IS NOT NULL);


CREATE UNIQUE INDEX "task_ticket_assignees_ticket_agent_uidx" ON "public"."task_ticket_assignees" USING "btree" ("ticket_id", "agent_id") WHERE ("agent_id" IS NOT NULL);


ALTER TABLE ONLY "public"."workspace_runtimes"
    ADD CONSTRAINT "workspace_runtimes_pkey" PRIMARY KEY ("tenant_id");


CREATE INDEX "workspace_runtimes_runtime_update_status_idx" ON "public"."workspace_runtimes" USING "btree" ("runtime_update_status");


CREATE UNIQUE INDEX "drive_objects_unique_sibling_idx" ON "public"."drive_objects" USING "btree" ("tenant_id", "owner_user_id", COALESCE("parent_id", '00000000-0000-0000-0000-000000000000'::"uuid"), "lower"("filename")) WHERE ("trashed_at" IS NULL);


CREATE INDEX "drive_objects_owner_parent_idx" ON "public"."drive_objects" USING "btree" ("tenant_id", "owner_user_id", "parent_id", "trashed_at");


CREATE INDEX "drive_objects_owner_trash_idx" ON "public"."drive_objects" USING "btree" ("tenant_id", "owner_user_id", "trashed_at") WHERE ("trashed_at" IS NOT NULL);


ALTER TABLE ONLY "public"."inbox_notifications"
    ADD CONSTRAINT "inbox_notifications_pkey" PRIMARY KEY ("id");


CREATE INDEX "inbox_notifications_user_created_idx" ON "public"."inbox_notifications" USING "btree" ("user_id", "created_at" DESC) WHERE ("dismissed_at" IS NULL);


CREATE INDEX "inbox_notifications_user_unread_idx" ON "public"."inbox_notifications" USING "btree" ("user_id") WHERE (("read_at" IS NULL) AND ("dismissed_at" IS NULL));


ALTER TABLE ONLY "public"."background_agent_runs"
    ADD CONSTRAINT "background_agent_runs_pkey" PRIMARY KEY ("id");


CREATE UNIQUE INDEX "background_agent_runs_tenant_runtime_run_id_key" ON "public"."background_agent_runs" USING "btree" ("tenant_id", "runtime_run_id") WHERE ("runtime_run_id" IS NOT NULL);


CREATE UNIQUE INDEX "background_agent_runs_tenant_idempotency_key_key" ON "public"."background_agent_runs" USING "btree" ("tenant_id", "idempotency_key") WHERE ("idempotency_key" IS NOT NULL);


CREATE INDEX "background_agent_runs_tenant_status_updated_idx" ON "public"."background_agent_runs" USING "btree" ("tenant_id", "status", "updated_at" DESC);


CREATE INDEX "background_agent_runs_tenant_session_created_idx" ON "public"."background_agent_runs" USING "btree" ("tenant_id", "session_id", "created_at" DESC) WHERE ("session_id" IS NOT NULL);


CREATE INDEX "background_agent_runs_tenant_agent_created_idx" ON "public"."background_agent_runs" USING "btree" ("tenant_id", "agent_id", "created_at" DESC) WHERE ("agent_id" IS NOT NULL);


CREATE INDEX "background_agent_runs_tenant_task_created_idx" ON "public"."background_agent_runs" USING "btree" ("tenant_id", "task_ticket_id", "created_at" DESC) WHERE ("task_ticket_id" IS NOT NULL);


ALTER TABLE ONLY "public"."runtime_tool_installs"
    ADD CONSTRAINT "runtime_tool_installs_pkey" PRIMARY KEY ("id");


CREATE UNIQUE INDEX "runtime_tool_installs_active_unique" ON "public"."runtime_tool_installs" USING "btree" ("tenant_id", "tool_key") WHERE ("status" = 'running'::"text");


CREATE INDEX "runtime_tool_installs_tenant_tool_started_idx" ON "public"."runtime_tool_installs" USING "btree" ("tenant_id", "tool_key", "started_at" DESC);


CREATE INDEX "runtime_tool_installs_running_heartbeat_idx" ON "public"."runtime_tool_installs" USING "btree" ("status", "last_heartbeat_at") WHERE ("status" = 'running'::"text");


CREATE UNIQUE INDEX "pending_approvals_session_tool_call_unique" ON "public"."pending_approvals" USING "btree" ("session_id", "tool_call_id") WHERE (("session_id" IS NOT NULL) AND ("tool_call_id" IS NOT NULL));


ALTER TABLE ONLY "public"."chat_session_shares"
    ADD CONSTRAINT "chat_session_shares_pkey" PRIMARY KEY ("session_id", "user_id");


CREATE INDEX "chat_session_shares_user_id_idx" ON "public"."chat_session_shares" USING "btree" ("user_id");


CREATE INDEX "chat_session_shares_session_id_idx" ON "public"."chat_session_shares" USING "btree" ("session_id");


ALTER TABLE ONLY "public"."task_projects"
    ADD CONSTRAINT "task_projects_pkey" PRIMARY KEY ("id");


CREATE INDEX "task_projects_tenant_idx" ON "public"."task_projects" USING "btree" ("tenant_id", "archived_at", "created_at" DESC);


CREATE INDEX "task_tickets_tenant_project_idx" ON "public"."task_tickets" USING "btree" ("tenant_id", "project_id");


ALTER TABLE ONLY "public"."drive_folder_shares"
    ADD CONSTRAINT "drive_folder_shares_pkey" PRIMARY KEY ("object_id", "user_id");


CREATE INDEX "drive_folder_shares_user_id_idx" ON "public"."drive_folder_shares" USING "btree" ("user_id");


CREATE INDEX "drive_folder_shares_object_id_idx" ON "public"."drive_folder_shares" USING "btree" ("object_id");


CREATE INDEX "drive_objects_folder_ready_at_idx" ON "public"."drive_objects" USING "btree" ("parent_id", "ready_at") WHERE (("kind" = 'file'::"text") AND ("status" = 'ready'::"text") AND ("trashed_at" IS NULL));


CREATE INDEX "workspace_runtimes_runtime_provider_idx" ON "public"."workspace_runtimes" USING "btree" ("runtime_provider");


ALTER TABLE ONLY "public"."workspace_runtime_secrets"
    ADD CONSTRAINT "workspace_runtime_secrets_pkey" PRIMARY KEY ("tenant_id");


CREATE UNIQUE INDEX "workspace_runtimes_provider_runtime_id_unique_idx" ON "public"."workspace_runtimes" USING "btree" ("runtime_provider", "provider_runtime_id") WHERE ("provider_runtime_id" IS NOT NULL);


CREATE INDEX "background_agent_runs_runtime_run_id_idx" ON "public"."background_agent_runs" USING "btree" ("runtime_run_id") WHERE ("runtime_run_id" IS NOT NULL);


CREATE INDEX "background_agent_runs_tenant_session_owner_status_created_idx" ON "public"."background_agent_runs" USING "btree" ("tenant_id", "session_id", "owner_user_id", "status", "created_at" DESC) WHERE ("session_id" IS NOT NULL);


CREATE UNIQUE INDEX "background_agent_runs_id_tenant_id_key" ON "public"."background_agent_runs" USING "btree" ("id", "tenant_id");


CREATE INDEX "workspace_runtimes_idle_sweep_idx" ON "public"."workspace_runtimes" USING "btree" ("runtime_provider", "status", "sleeping", "last_active_at");


ALTER TABLE ONLY "public"."runtime_images"
    ADD CONSTRAINT "runtime_images_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."runtime_images"
    ADD CONSTRAINT "runtime_images_version_key" UNIQUE ("version");


CREATE UNIQUE INDEX "runtime_images_latest_channel_idx" ON "public"."runtime_images" USING "btree" ("channel") WHERE "is_latest";


CREATE INDEX "runtime_images_channel_created_idx" ON "public"."runtime_images" USING "btree" ("channel", "created_at" DESC);


CREATE INDEX "workspace_runtimes_runtime_image_ref_idx" ON "public"."workspace_runtimes" USING "btree" ("runtime_image_ref");


ALTER TABLE ONLY "public"."channel_connections"
    ADD CONSTRAINT "channel_connections_pkey" PRIMARY KEY ("id");


CREATE UNIQUE INDEX "channel_connections_tenant_agent_platform_unique" ON "public"."channel_connections" USING "btree" ("tenant_id", "agent_slug", "platform");


CREATE INDEX "channel_connections_tenant_agent_idx" ON "public"."channel_connections" USING "btree" ("tenant_id", "agent_slug");


CREATE UNIQUE INDEX "usage_rollups_tenant_agent_window_unique" ON "public"."usage_rollups" USING "btree" ("tenant_id", "agent_id", "window_start") WHERE ("agent_id" IS NOT NULL);


ALTER TABLE ONLY "public"."agent_mcp_servers"
    ADD CONSTRAINT "agent_mcp_servers_pkey" PRIMARY KEY ("id");


CREATE INDEX "agent_mcp_servers_tenant_idx" ON "public"."agent_mcp_servers" USING "btree" ("tenant_id");


CREATE INDEX "agents_source_agent_id_idx" ON "public"."agents" USING "btree" ("source_agent_id") WHERE ("source_agent_id" IS NOT NULL);


ALTER TABLE ONLY "public"."runtime_email_sends"
    ADD CONSTRAINT "runtime_email_sends_pkey" PRIMARY KEY ("id");


CREATE INDEX "runtime_email_sends_tenant_created_idx" ON "public"."runtime_email_sends" USING "btree" ("tenant_id", "created_at" DESC);


CREATE UNIQUE INDEX "agent_mcp_servers_oauth_state_idx" ON "public"."agent_mcp_servers" USING "btree" ("oauth_state") WHERE ("oauth_state" IS NOT NULL);


CREATE INDEX "chat_sessions_tenant_last_message_idx" ON "public"."chat_sessions" USING "btree" ("tenant_id", "last_message_at" DESC);


CREATE INDEX "background_agent_runs_session_idx" ON "public"."background_agent_runs" USING "btree" ("session_id");


CREATE INDEX "background_agent_runs_agent_idx" ON "public"."background_agent_runs" USING "btree" ("agent_id");


CREATE INDEX "pending_approvals_agent_idx" ON "public"."pending_approvals" USING "btree" ("agent_id");


CREATE INDEX "tenant_catalog_installs_catalog_item_idx" ON "public"."tenant_catalog_installs" USING "btree" ("catalog_item_id");


CREATE INDEX "chat_sessions_channel_platform_idx" ON "public"."chat_sessions" USING "btree" ("tenant_id", "last_message_at" DESC) WHERE ("channel_platform" IS NOT NULL);


ALTER TABLE ONLY "public"."tenant_llm_oauth_creds"
    ADD CONSTRAINT "tenant_llm_oauth_creds_pkey" PRIMARY KEY ("id");


CREATE UNIQUE INDEX "tenant_llm_oauth_creds_pairing_code_idx" ON "public"."tenant_llm_oauth_creds" USING "btree" ("pairing_code") WHERE ("pairing_code" IS NOT NULL);


CREATE INDEX "tenant_llm_oauth_creds_tenant_idx" ON "public"."tenant_llm_oauth_creds" USING "btree" ("tenant_id");


CREATE INDEX "agents_owner_user_id_idx" ON "public"."agents" USING "btree" ("owner_user_id") WHERE ("owner_user_id" IS NOT NULL);


ALTER TABLE ONLY "public"."agent_members"
    ADD CONSTRAINT "agent_members_pkey" PRIMARY KEY ("agent_id", "user_id");


CREATE INDEX "agent_members_user_idx" ON "public"."agent_members" USING "btree" ("user_id");


CREATE INDEX "agent_members_tenant_idx" ON "public"."agent_members" USING "btree" ("tenant_id");


CREATE INDEX "agents_cloned_from_agent_id_idx" ON "public"."agents" USING "btree" ("cloned_from_agent_id") WHERE ("cloned_from_agent_id" IS NOT NULL);


CREATE UNIQUE INDEX "tenant_llm_oauth_creds_tenant_provider_owner_idx" ON "public"."tenant_llm_oauth_creds" USING "btree" ("tenant_id", "provider", "owner_user_id");


CREATE INDEX "agent_mcp_servers_owner_idx" ON "public"."agent_mcp_servers" USING "btree" ("tenant_id", "owner_user_id");


CREATE UNIQUE INDEX "agent_mcp_servers_runtime_ref_idx" ON "public"."agent_mcp_servers" USING "btree" ("tenant_id", "runtime_mcp_client_id", "runtime_server_key", "owner_user_id") WHERE ("lane" = 'runtime'::"text");


CREATE INDEX "embed_chain_members_user_idx" ON "public"."embed_chain_members" USING "btree" ("user_id");


ALTER TABLE ONLY "public"."embed_tickets"
    ADD CONSTRAINT "embed_tickets_pkey" PRIMARY KEY ("id");


CREATE INDEX "embed_tickets_expiry_idx" ON "public"."embed_tickets" USING "btree" ("expires_at");


CREATE INDEX "agents_template_id_idx" ON "public"."agents" USING "btree" ("template_id") WHERE ("template_id" IS NOT NULL);


ALTER TABLE ONLY "public"."project_members"
    ADD CONSTRAINT "project_members_pkey" PRIMARY KEY ("id");


CREATE UNIQUE INDEX "project_members_identity_key" ON "public"."project_members" USING "btree" ("project_id", "member_kind", "member_key");


CREATE INDEX "project_members_tenant_idx" ON "public"."project_members" USING "btree" ("tenant_id");


CREATE INDEX "project_members_tenant_agent_idx" ON "public"."project_members" USING "btree" ("tenant_id", "agent_slug") WHERE ("member_kind" = 'agent'::"text");


ALTER TABLE ONLY "public"."embed_workspace_configs"
    ADD CONSTRAINT "embed_workspace_configs_pkey" PRIMARY KEY ("tenant_id");


ALTER TABLE ONLY "public"."embed_chain_members"
    ADD CONSTRAINT "embed_chain_members_pkey" PRIMARY KEY ("tenant_id", "email");


CREATE INDEX "embed_chain_members_chain_idx" ON "public"."embed_chain_members" USING "btree" ("tenant_id", "chain_id");


ALTER TABLE ONLY "public"."slack_config_tokens"
    ADD CONSTRAINT "slack_config_tokens_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."org_chart_layouts"
    ADD CONSTRAINT "org_chart_layouts_pkey" PRIMARY KEY ("tenant_id", "user_id");


ALTER TABLE ONLY "public"."line_user_links"
    ADD CONSTRAINT "line_user_links_pkey" PRIMARY KEY ("id");


CREATE UNIQUE INDEX "line_user_links_tenant_agent_line_unique" ON "public"."line_user_links" USING "btree" ("tenant_id", "agent_slug", "line_user_id");


CREATE UNIQUE INDEX "line_user_links_tenant_agent_user_unique" ON "public"."line_user_links" USING "btree" ("tenant_id", "agent_slug", "user_id");


ALTER TABLE ONLY "public"."line_pairing_codes"
    ADD CONSTRAINT "line_pairing_codes_pkey" PRIMARY KEY ("id");


CREATE UNIQUE INDEX "line_pairing_codes_active_unique" ON "public"."line_pairing_codes" USING "btree" ("tenant_id", "agent_slug", "code") WHERE ("claimed_at" IS NULL);


CREATE INDEX "line_pairing_codes_user_idx" ON "public"."line_pairing_codes" USING "btree" ("tenant_id", "agent_slug", "user_id");


ALTER TABLE ONLY "public"."runtime_line_notifies"
    ADD CONSTRAINT "runtime_line_notifies_pkey" PRIMARY KEY ("id");


CREATE INDEX "runtime_line_notifies_tenant_created_idx" ON "public"."runtime_line_notifies" USING "btree" ("tenant_id", "created_at" DESC);


CREATE UNIQUE INDEX "tenant_llm_oauth_creds_tenant_provider_agent_idx" ON "public"."tenant_llm_oauth_creds" USING "btree" ("tenant_id", "provider", "agent_id");


CREATE INDEX "tenant_llm_oauth_creds_agent_idx" ON "public"."tenant_llm_oauth_creds" USING "btree" ("agent_id") WHERE ("agent_id" IS NOT NULL);


CREATE UNIQUE INDEX "agent_mcp_servers_runtime_agent_idx" ON "public"."agent_mcp_servers" USING "btree" ("tenant_id", "runtime_mcp_client_id", "runtime_server_key", "agent_id") WHERE ("lane" = 'runtime'::"text");


CREATE INDEX "agent_mcp_servers_agent_idx" ON "public"."agent_mcp_servers" USING "btree" ("agent_id") WHERE ("agent_id" IS NOT NULL);


ALTER TABLE ONLY "public"."agent_questions"
    ADD CONSTRAINT "agent_questions_pkey" PRIMARY KEY ("id");


CREATE INDEX "agent_questions_target_pending_idx" ON "public"."agent_questions" USING "btree" ("tenant_id", "target_user_id") WHERE ("status" = 'pending'::"text");


CREATE INDEX "agent_questions_session_pending_idx" ON "public"."agent_questions" USING "btree" ("session_id") WHERE ("status" = 'pending'::"text");


ALTER TABLE ONLY "public"."project_comments"
    ADD CONSTRAINT "project_comments_pkey" PRIMARY KEY ("id");


CREATE INDEX "project_comments_anchor_idx" ON "public"."project_comments" USING "btree" ("project_id", "anchor_kind", "anchor_ref", "created_at" DESC);


CREATE INDEX "project_comments_parent_idx" ON "public"."project_comments" USING "btree" ("parent_id") WHERE ("parent_id" IS NOT NULL);


ALTER TABLE ONLY "public"."project_topics"
    ADD CONSTRAINT "project_topics_pkey" PRIMARY KEY ("id");


CREATE UNIQUE INDEX "project_topics_project_slug_key" ON "public"."project_topics" USING "btree" ("project_id", "slug");


CREATE UNIQUE INDEX "project_topics_project_default_key" ON "public"."project_topics" USING "btree" ("project_id") WHERE "is_default";


CREATE INDEX "project_topics_project_activity_idx" ON "public"."project_topics" USING "btree" ("project_id", "last_message_at" DESC NULLS LAST);


ALTER TABLE ONLY "public"."workspace_skills"
    ADD CONSTRAINT "workspace_skills_pkey" PRIMARY KEY ("tenant_id", "skill_id");


CREATE INDEX "task_comments_parent_idx" ON "public"."task_comments" USING "btree" ("parent_id") WHERE ("parent_id" IS NOT NULL);


ALTER TABLE ONLY "public"."line_followers"
    ADD CONSTRAINT "line_followers_pkey" PRIMARY KEY ("id");


CREATE UNIQUE INDEX "line_followers_tenant_agent_line_unique" ON "public"."line_followers" USING "btree" ("tenant_id", "agent_slug", "line_user_id");


CREATE INDEX "line_followers_roster_idx" ON "public"."line_followers" USING "btree" ("tenant_id", "agent_slug", "status");


ALTER TABLE ONLY "public"."project_page_publications"
    ADD CONSTRAINT "project_page_publications_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."project_page_publications"
    ADD CONSTRAINT "project_page_publications_public_id_key" UNIQUE ("public_id");


ALTER TABLE ONLY "public"."project_page_publications"
    ADD CONSTRAINT "project_page_publications_project_id_path_key" UNIQUE ("project_id", "path");


CREATE INDEX "project_page_publications_tenant_idx" ON "public"."project_page_publications" USING "btree" ("tenant_id");


ALTER TABLE ONLY "public"."observability_archive_partitions"
    ADD CONSTRAINT "observability_archive_partitions_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."observability_archive_partitions"
    ADD CONSTRAINT "observability_archive_partitions_tenant_id_domain_day_key" UNIQUE ("tenant_id", "domain", "day");


CREATE INDEX "observability_archive_partitions_tenant_domain_day_idx" ON "public"."observability_archive_partitions" USING "btree" ("tenant_id", "domain", "day");


ALTER TABLE ONLY "public"."background_run_log_archives"
    ADD CONSTRAINT "background_run_log_archives_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."background_run_log_archives"
    ADD CONSTRAINT "background_run_log_archives_tenant_id_day_key" UNIQUE ("tenant_id", "day");


CREATE INDEX "background_run_log_archives_tenant_day_idx" ON "public"."background_run_log_archives" USING "btree" ("tenant_id", "day" DESC);


ALTER TABLE ONLY "public"."feed_channels"
    ADD CONSTRAINT "feed_channels_pkey" PRIMARY KEY ("id");


CREATE UNIQUE INDEX "feed_channels_tenant_slug_key" ON "public"."feed_channels" USING "btree" ("tenant_id", "slug");


CREATE UNIQUE INDEX "feed_channels_tenant_default_key" ON "public"."feed_channels" USING "btree" ("tenant_id") WHERE "is_default";


CREATE INDEX "feed_channels_tenant_activity_idx" ON "public"."feed_channels" USING "btree" ("tenant_id", "last_message_at" DESC NULLS LAST);


ALTER TABLE ONLY "public"."feed_messages"
    ADD CONSTRAINT "feed_messages_pkey" PRIMARY KEY ("id");


CREATE INDEX "feed_messages_channel_idx" ON "public"."feed_messages" USING "btree" ("channel_id", "created_at" DESC);


CREATE INDEX "feed_messages_parent_idx" ON "public"."feed_messages" USING "btree" ("parent_id") WHERE ("parent_id" IS NOT NULL);


ALTER TABLE ONLY "public"."feed_read_state"
    ADD CONSTRAINT "feed_read_state_pkey" PRIMARY KEY ("channel_id", "user_id");


CREATE INDEX "feed_read_state_user_idx" ON "public"."feed_read_state" USING "btree" ("tenant_id", "user_id");


ALTER TABLE ONLY "public"."feed_channel_members"
    ADD CONSTRAINT "feed_channel_members_pkey" PRIMARY KEY ("id");


CREATE UNIQUE INDEX "feed_channel_members_identity_key" ON "public"."feed_channel_members" USING "btree" ("channel_id", "member_kind", "member_key");


CREATE INDEX "feed_channel_members_tenant_idx" ON "public"."feed_channel_members" USING "btree" ("tenant_id");


CREATE INDEX "feed_channel_members_tenant_user_idx" ON "public"."feed_channel_members" USING "btree" ("tenant_id", "user_id") WHERE ("member_kind" = 'user'::"text");


CREATE INDEX "feed_channel_members_tenant_agent_idx" ON "public"."feed_channel_members" USING "btree" ("tenant_id", "agent_slug") WHERE ("member_kind" = 'agent'::"text");


CREATE UNIQUE INDEX "inbox_notifications_run_interrupted_unique" ON "public"."inbox_notifications" USING "btree" ("tenant_id", "user_id", (("payload" ->> 'runId'::"text"))) WHERE ("kind" = 'agent_run_interrupted'::"text");


CREATE UNIQUE INDEX "tenant_llm_oauth_creds_tenant_provider_workspace_idx" ON "public"."tenant_llm_oauth_creds" USING "btree" ("tenant_id", "provider") WHERE (("agent_id" IS NULL) AND ("owner_user_id" IS NULL));


ALTER TABLE ONLY "public"."chat_session_read_state"
    ADD CONSTRAINT "chat_session_read_state_pkey" PRIMARY KEY ("session_id", "user_id");


CREATE INDEX "chat_session_read_state_user_idx" ON "public"."chat_session_read_state" USING "btree" ("tenant_id", "user_id");


ALTER TABLE ONLY "public"."feed_thread_read_state"
    ADD CONSTRAINT "feed_thread_read_state_pkey" PRIMARY KEY ("parent_id", "user_id");


CREATE INDEX "feed_thread_read_user_idx" ON "public"."feed_thread_read_state" USING "btree" ("tenant_id", "user_id", "channel_id");


ALTER TABLE ONLY "public"."feed_notification_preferences"
    ADD CONSTRAINT "feed_notification_preferences_pkey" PRIMARY KEY ("channel_id", "user_id");


ALTER TABLE ONLY "public"."feed_activity"
    ADD CONSTRAINT "feed_activity_pkey" PRIMARY KEY ("tenant_id", "user_id");


CREATE INDEX "feed_messages_body_search_idx" ON "public"."feed_messages" USING "gin" ("body" "extensions"."gin_trgm_ops");


CREATE INDEX "feed_messages_author_idx" ON "public"."feed_messages" USING "btree" ("tenant_id", "author_id", "created_at" DESC);


CREATE INDEX "feed_messages_body_full_text_idx" ON "public"."feed_messages" USING "pgroonga" ("body");


ALTER TABLE ONLY "public"."member_onboardings"
    ADD CONSTRAINT "member_onboardings_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."member_onboardings"
    ADD CONSTRAINT "member_onboardings_channel_id_key" UNIQUE ("channel_id");


ALTER TABLE ONLY "public"."member_onboardings"
    ADD CONSTRAINT "member_onboardings_project_id_key" UNIQUE ("project_id");


ALTER TABLE ONLY "public"."member_onboardings"
    ADD CONSTRAINT "member_onboardings_tenant_id_user_id_key" UNIQUE ("tenant_id", "user_id");


CREATE UNIQUE INDEX "feed_channels_onboarding_owner_key" ON "public"."feed_channels" USING "btree" ("tenant_id", "onboarding_owner_user_id") WHERE ("onboarding_owner_user_id" IS NOT NULL);


CREATE UNIQUE INDEX "feed_messages_onboarding_key" ON "public"."feed_messages" USING "btree" ("channel_id", "onboarding_key");


ALTER TABLE ONLY "public"."member_presence"
    ADD CONSTRAINT "member_presence_pkey" PRIMARY KEY ("tenant_id", "user_id");


ALTER TABLE ONLY "public"."observability_daily_usage"
    ADD CONSTRAINT "observability_daily_usage_pkey" PRIMARY KEY ("tenant_id", "day", "agent_slug", "source");


CREATE INDEX "observability_daily_usage_tenant_source_day_idx" ON "public"."observability_daily_usage" USING "btree" ("tenant_id", "source", "day");


ALTER TABLE ONLY "public"."channel_user_links"
    ADD CONSTRAINT "channel_user_links_pkey" PRIMARY KEY ("id");


CREATE UNIQUE INDEX "channel_user_links_sender_unique" ON "public"."channel_user_links" USING "btree" ("tenant_id", "agent_slug", "platform", "external_user_id");


CREATE UNIQUE INDEX "channel_user_links_member_unique" ON "public"."channel_user_links" USING "btree" ("tenant_id", "agent_slug", "platform", "user_id");


ALTER TABLE ONLY "public"."channel_pairing_codes"
    ADD CONSTRAINT "channel_pairing_codes_pkey" PRIMARY KEY ("id");


CREATE UNIQUE INDEX "channel_pairing_codes_active_unique" ON "public"."channel_pairing_codes" USING "btree" ("tenant_id", "agent_slug", "platform", "code") WHERE ("claimed_at" IS NULL);


CREATE INDEX "channel_pairing_codes_user_idx" ON "public"."channel_pairing_codes" USING "btree" ("tenant_id", "agent_slug", "platform", "user_id");


CREATE INDEX "feed_messages_turn_idx" ON "public"."feed_messages" USING "btree" ("turn_id") WHERE ("turn_id" IS NOT NULL);


ALTER TABLE ONLY "public"."feed_channel_seqs"
    ADD CONSTRAINT "feed_channel_seqs_pkey" PRIMARY KEY ("channel_id");


ALTER TABLE ONLY "public"."feed_events"
    ADD CONSTRAINT "feed_events_pkey" PRIMARY KEY ("channel_id", "seq");


CREATE INDEX "feed_events_created_idx" ON "public"."feed_events" USING "btree" ("created_at");


ALTER TABLE ONLY "public"."agent_turns"
    ADD CONSTRAINT "agent_turns_pkey" PRIMARY KEY ("id");


CREATE INDEX "agent_turns_deliverable_idx" ON "public"."agent_turns" USING "btree" ("created_at") WHERE ("status" = ANY (ARRAY['ready'::"text", 'delivered'::"text", 'working'::"text"]));


CREATE INDEX "agent_turns_lease_idx" ON "public"."agent_turns" USING "btree" ("lease_until") WHERE ("status" = ANY (ARRAY['delivered'::"text", 'working'::"text"]));


CREATE INDEX "agent_turns_after_idx" ON "public"."agent_turns" USING "btree" ("after_turn_id") WHERE ("after_turn_id" IS NOT NULL);


CREATE INDEX "agent_turns_channel_idx" ON "public"."agent_turns" USING "btree" ("channel_id", "created_at" DESC);


ALTER TABLE ONLY "public"."agent_turn_inputs"
    ADD CONSTRAINT "agent_turn_inputs_pkey" PRIMARY KEY ("turn_id", "message_id");


CREATE INDEX "agent_turn_inputs_message_idx" ON "public"."agent_turn_inputs" USING "btree" ("message_id");


CREATE INDEX "project_comments_turn_idx" ON "public"."project_comments" USING "btree" ("turn_id") WHERE ("turn_id" IS NOT NULL);


CREATE INDEX "task_comments_turn_idx" ON "public"."task_comments" USING "btree" ("turn_id") WHERE ("turn_id" IS NOT NULL);


CREATE INDEX "agent_turns_project_idx" ON "public"."agent_turns" USING "btree" ("project_id", "created_at" DESC) WHERE ("project_id" IS NOT NULL);


CREATE INDEX "agent_turns_ticket_idx" ON "public"."agent_turns" USING "btree" ("ticket_id", "created_at" DESC) WHERE ("ticket_id" IS NOT NULL);


ALTER TABLE ONLY "public"."discussion_event_seqs"
    ADD CONSTRAINT "discussion_event_seqs_pkey" PRIMARY KEY ("stream");


ALTER TABLE ONLY "public"."discussion_events"
    ADD CONSTRAINT "discussion_events_pkey" PRIMARY KEY ("stream", "seq");


CREATE INDEX "discussion_events_created_idx" ON "public"."discussion_events" USING "btree" ("created_at");


ALTER TABLE ONLY "public"."workspace_file_publications"
    ADD CONSTRAINT "workspace_file_publications_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."workspace_file_publications"
    ADD CONSTRAINT "workspace_file_publications_public_id_key" UNIQUE ("public_id");


ALTER TABLE ONLY "public"."workspace_file_publications"
    ADD CONSTRAINT "workspace_file_publications_r2_key_key" UNIQUE ("r2_key");


ALTER TABLE ONLY "public"."workspace_file_publications"
    ADD CONSTRAINT "workspace_file_publications_tenant_id_owner_user_id_agent_s_key" UNIQUE ("tenant_id", "owner_user_id", "agent_slug", "path");


ALTER TABLE ONLY "public"."agent_file_links"
    ADD CONSTRAINT "agent_file_links_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."agent_file_links"
    ADD CONSTRAINT "agent_file_links_link_id_key" UNIQUE ("link_id");


ALTER TABLE ONLY "public"."agent_file_links"
    ADD CONSTRAINT "agent_file_links_r2_key_key" UNIQUE ("r2_key");


CREATE INDEX "agent_file_links_tenant_created_idx" ON "public"."agent_file_links" USING "btree" ("tenant_id", "created_at" DESC);


CREATE INDEX "agent_file_links_pending_idx" ON "public"."agent_file_links" USING "btree" ("created_at") WHERE ("status" = 'pending'::"text");


ALTER TABLE ONLY "public"."data_deletion_jobs"
    ADD CONSTRAINT "data_deletion_jobs_pkey" PRIMARY KEY ("id");


CREATE INDEX "data_deletion_jobs_due_idx" ON "public"."data_deletion_jobs" USING "btree" ("next_attempt_at") WHERE ("status" = ANY (ARRAY['pending'::"text", 'running'::"text"]));


CREATE INDEX "data_deletion_jobs_tenant_created_idx" ON "public"."data_deletion_jobs" USING "btree" ("tenant_id", "created_at" DESC);


ALTER TABLE ONLY "public"."tiktok_post_settings"
    ADD CONSTRAINT "tiktok_post_settings_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."tiktok_post_settings"
    ADD CONSTRAINT "tiktok_post_settings_approval_id_key" UNIQUE ("approval_id");


CREATE INDEX "tiktok_post_settings_key_idx" ON "public"."tiktok_post_settings" USING "btree" ("tenant_id", "agent_id", "post_key");


CREATE INDEX "tiktok_post_settings_created_idx" ON "public"."tiktok_post_settings" USING "btree" ("created_at");


CREATE INDEX "chat_sessions_agent_last_message_idx" ON "public"."chat_sessions" USING "btree" ("agent_id", "last_message_at" DESC);


ALTER TABLE ONLY "public"."tiktok_post_forms"
    ADD CONSTRAINT "tiktok_post_forms_pkey" PRIMARY KEY ("id");


CREATE INDEX "tiktok_post_forms_created_idx" ON "public"."tiktok_post_forms" USING "btree" ("created_at");


ALTER TABLE ONLY "public"."api_clients"
    ADD CONSTRAINT "api_clients_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."api_client_keys"
    ADD CONSTRAINT "api_client_keys_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."api_client_keys"
    ADD CONSTRAINT "api_client_keys_hash_key" UNIQUE ("key_hash");


CREATE INDEX "api_client_keys_client_idx" ON "public"."api_client_keys" USING "btree" ("client_id");


ALTER TABLE ONLY "public"."api_client_computers"
    ADD CONSTRAINT "api_client_computers_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."api_client_computers"
    ADD CONSTRAINT "api_client_computers_tenant_key" UNIQUE ("tenant_id");


ALTER TABLE ONLY "public"."api_client_computers"
    ADD CONSTRAINT "api_client_computers_external_key" UNIQUE ("client_id", "mode", "external_id");


ALTER TABLE ONLY "public"."client_conversations"
    ADD CONSTRAINT "client_conversations_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."client_conversations"
    ADD CONSTRAINT "client_conversations_external_key" UNIQUE ("client_computer_id", "external_id");


CREATE INDEX "client_conversations_tenant_idx" ON "public"."client_conversations" USING "btree" ("tenant_id");


ALTER TABLE ONLY "public"."client_messages"
    ADD CONSTRAINT "client_messages_pkey" PRIMARY KEY ("id");


CREATE UNIQUE INDEX "client_messages_external_idx" ON "public"."client_messages" USING "btree" ("conversation_id", "external_id") WHERE ("external_id" IS NOT NULL);


CREATE INDEX "client_messages_turn_idx" ON "public"."client_messages" USING "btree" ("turn_id") WHERE ("turn_id" IS NOT NULL);


CREATE INDEX "client_messages_created_idx" ON "public"."client_messages" USING "btree" ("created_at");


ALTER TABLE ONLY "public"."client_events"
    ADD CONSTRAINT "client_events_pkey" PRIMARY KEY ("id");


CREATE INDEX "client_events_pending_idx" ON "public"."client_events" USING "btree" ("conversation_id", "seq") WHERE (("delivered_at" IS NULL) AND ("gave_up_at" IS NULL));


CREATE INDEX "client_events_created_idx" ON "public"."client_events" USING "btree" ("created_at");


CREATE UNIQUE INDEX "agent_turns_one_live_idx" ON "public"."agent_turns" USING "btree" ("conversation_key", "agent_id") WHERE ("status" = ANY (ARRAY['queued'::"text", 'ready'::"text", 'delivered'::"text", 'working'::"text"]));


CREATE INDEX "agent_turns_client_conversation_idx" ON "public"."agent_turns" USING "btree" ("client_conversation_id", "created_at" DESC) WHERE ("client_conversation_id" IS NOT NULL);


CREATE INDEX "client_events_computer_pending_idx" ON "public"."client_events" USING "btree" ("created_at") WHERE (("conversation_id" IS NULL) AND ("delivered_at" IS NULL) AND ("gave_up_at" IS NULL));


ALTER TABLE ONLY "public"."client_card_links"
    ADD CONSTRAINT "client_card_links_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."client_card_links"
    ADD CONSTRAINT "client_card_links_token_hash_key" UNIQUE ("token_hash");


CREATE INDEX "client_card_links_card_idx" ON "public"."client_card_links" USING "btree" ("message_id", "request_index");


CREATE INDEX "client_card_links_waiting_idx" ON "public"."client_card_links" USING "btree" ("started_at") WHERE (("started_at" IS NOT NULL) AND ("settled_at" IS NULL));


CREATE INDEX "client_card_links_untold_idx" ON "public"."client_card_links" USING "btree" ("settled_at") WHERE ("winner" AND ("told_agent_at" IS NULL));


CREATE INDEX "client_card_links_agent_idx" ON "public"."client_card_links" USING "btree" ("agent_id", "target", "started_at") WHERE (("started_at" IS NOT NULL) AND ("settled_at" IS NULL));


ALTER TABLE ONLY "public"."client_turn_usage"
    ADD CONSTRAINT "client_turn_usage_pkey" PRIMARY KEY ("turn_id", "provider", "model");


CREATE INDEX "client_turn_usage_client_idx" ON "public"."client_turn_usage" USING "btree" ("client_id", "mode", "completed_at");


CREATE INDEX "client_turn_usage_computer_idx" ON "public"."client_turn_usage" USING "btree" ("client_computer_id", "completed_at");


ALTER TABLE ONLY "public"."specialist_setup_projects"
    ADD CONSTRAINT "specialist_setup_projects_pkey" PRIMARY KEY ("tenant_id", "user_id", "agent_id");


ALTER TABLE ONLY "public"."mac_link_requests"
    ADD CONSTRAINT "mac_link_requests_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."mac_link_requests"
    ADD CONSTRAINT "mac_link_requests_user_code_key" UNIQUE ("user_code");


ALTER TABLE ONLY "public"."mac_link_requests"
    ADD CONSTRAINT "mac_link_requests_device_code_hash_key" UNIQUE ("device_code_hash");


CREATE INDEX "mac_link_requests_expires_at_idx" ON "public"."mac_link_requests" USING "btree" ("expires_at");


ALTER TABLE ONLY "public"."mac_links"
    ADD CONSTRAINT "mac_links_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."mac_links"
    ADD CONSTRAINT "mac_links_token_hash_key" UNIQUE ("token_hash");


ALTER TABLE ONLY "public"."mac_links"
    ADD CONSTRAINT "mac_links_user_id_mac_id_key" UNIQUE ("user_id", "mac_id");


ALTER TABLE ONLY "public"."account_file_shares"
    ADD CONSTRAINT "account_file_shares_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."account_file_shares"
    ADD CONSTRAINT "account_file_shares_public_id_key" UNIQUE ("public_id");


ALTER TABLE ONLY "public"."account_file_shares"
    ADD CONSTRAINT "account_file_shares_r2_key_key" UNIQUE ("r2_key");


ALTER TABLE ONLY "public"."account_file_shares"
    ADD CONSTRAINT "account_file_shares_owner_user_id_mac_id_source_key" UNIQUE ("owner_user_id", "mac_id", "source");


CREATE INDEX "account_file_shares_owner_idx" ON "public"."account_file_shares" USING "btree" ("owner_user_id", "created_at");


ALTER TABLE ONLY "public"."file_share_reports"
    ADD CONSTRAINT "file_share_reports_pkey" PRIMARY KEY ("id");


CREATE INDEX "file_share_reports_public_id_idx" ON "public"."file_share_reports" USING "btree" ("public_id");


ALTER TABLE ONLY "public"."mac_cloud_link"
    ADD CONSTRAINT "mac_cloud_link_pkey" PRIMARY KEY ("id");


CREATE INDEX "mac_link_requests_requester_idx" ON "public"."mac_link_requests" USING "btree" ("requester", "created_at") WHERE ("requester" IS NOT NULL);


ALTER TABLE ONLY "private"."task_ticket_projects_before_one_kind"
    ADD CONSTRAINT "task_ticket_projects_before_one_kind_pkey" PRIMARY KEY ("ticket_id");


ALTER TABLE ONLY "private"."task_run_notices_linked_2026_12_10"
    ADD CONSTRAINT "task_run_notices_linked_2026_12_10_pkey" PRIMARY KEY ("notification_id");


ALTER TABLE ONLY "public"."mac_remote_tunnels"
    ADD CONSTRAINT "mac_remote_tunnels_pkey" PRIMARY KEY ("id");


ALTER TABLE ONLY "public"."mac_remote_tunnels"
    ADD CONSTRAINT "mac_remote_tunnels_label_key" UNIQUE ("label");


ALTER TABLE ONLY "public"."mac_remote_tunnels"
    ADD CONSTRAINT "mac_remote_tunnels_tunnel_id_key" UNIQUE ("tunnel_id");


ALTER TABLE ONLY "public"."mac_remote_tunnels"
    ADD CONSTRAINT "mac_remote_tunnels_user_id_mac_id_key" UNIQUE ("user_id", "mac_id");


CREATE OR REPLACE TRIGGER "agent_mcp_servers_set_updated_at" BEFORE UPDATE ON "public"."agent_mcp_servers" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "agent_members_onboarding_privacy" BEFORE INSERT OR UPDATE ON "public"."agent_members" FOR EACH ROW EXECUTE FUNCTION "private"."guard_onboarding_agent_grant"();


CREATE OR REPLACE TRIGGER "agents_onboarding_privacy" BEFORE INSERT OR UPDATE ON "public"."agents" FOR EACH ROW EXECUTE FUNCTION "private"."guard_onboarding_agent"();


CREATE OR REPLACE TRIGGER "api_client_computers_status" BEFORE UPDATE ON "public"."api_client_computers" FOR EACH ROW EXECUTE FUNCTION "private"."api_client_computers_status"();


CREATE OR REPLACE TRIGGER "background_agent_runs_broadcast" AFTER INSERT OR UPDATE OF "status", "runtime_run_id" ON "public"."background_agent_runs" FOR EACH ROW EXECUTE FUNCTION "private"."chat_runs_broadcast"();


CREATE OR REPLACE TRIGGER "background_agent_runs_bump_last_reply_at" AFTER UPDATE OF "status" ON "public"."background_agent_runs" FOR EACH ROW EXECUTE FUNCTION "public"."chat_sessions_bump_last_reply_at"();


CREATE OR REPLACE TRIGGER "background_agent_runs_set_updated_at" BEFORE UPDATE ON "public"."background_agent_runs" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "channel_connections_set_updated_at" BEFORE UPDATE ON "public"."channel_connections" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "client_messages_event" AFTER INSERT OR UPDATE ON "public"."client_messages" FOR EACH ROW EXECUTE FUNCTION "private"."client_messages_event"();


CREATE OR REPLACE TRIGGER "discussion_events_broadcast" AFTER INSERT ON "public"."discussion_events" FOR EACH ROW EXECUTE FUNCTION "private"."discussion_events_broadcast"();


CREATE OR REPLACE TRIGGER "drive_objects_onboarding_privacy" BEFORE INSERT OR UPDATE ON "public"."drive_objects" FOR EACH ROW EXECUTE FUNCTION "private"."guard_onboarding_drive_object"();


CREATE OR REPLACE TRIGGER "drive_objects_set_ready_at" BEFORE INSERT OR UPDATE ON "public"."drive_objects" FOR EACH ROW EXECUTE FUNCTION "public"."set_drive_object_ready_at"();


CREATE OR REPLACE TRIGGER "drive_objects_set_updated_at" BEFORE UPDATE ON "public"."drive_objects" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "feed_channel_members_audience" AFTER INSERT OR DELETE OR UPDATE ON "public"."feed_channel_members" FOR EACH ROW EXECUTE FUNCTION "private"."guard_group_audience"();


CREATE OR REPLACE TRIGGER "feed_channels_activity" BEFORE DELETE OR UPDATE ON "public"."feed_channels" FOR EACH ROW EXECUTE FUNCTION "private"."feed_activity_changed"();


CREATE OR REPLACE TRIGGER "feed_channels_created" AFTER INSERT ON "public"."feed_channels" FOR EACH ROW EXECUTE FUNCTION "private"."feed_activity_changed"();


CREATE OR REPLACE TRIGGER "feed_channels_onboarding_privacy" BEFORE INSERT OR UPDATE ON "public"."feed_channels" FOR EACH ROW EXECUTE FUNCTION "private"."guard_onboarding_group"();


CREATE OR REPLACE TRIGGER "feed_channels_set_updated_at" BEFORE UPDATE ON "public"."feed_channels" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "feed_events_broadcast" AFTER INSERT ON "public"."feed_events" FOR EACH ROW EXECUTE FUNCTION "private"."feed_events_broadcast"();


CREATE OR REPLACE TRIGGER "feed_members_activity" AFTER INSERT OR DELETE OR UPDATE ON "public"."feed_channel_members" FOR EACH ROW EXECUTE FUNCTION "private"."feed_activity_changed"();


CREATE OR REPLACE TRIGGER "feed_messages_activity" AFTER INSERT ON "public"."feed_messages" FOR EACH ROW WHEN (("new"."status" <> 'streaming'::"text")) EXECUTE FUNCTION "private"."feed_activity_changed"();


CREATE OR REPLACE TRIGGER "feed_messages_activity_delete" AFTER DELETE ON "public"."feed_messages" FOR EACH ROW EXECUTE FUNCTION "private"."feed_activity_changed"();


CREATE OR REPLACE TRIGGER "feed_messages_activity_update" AFTER UPDATE ON "public"."feed_messages" FOR EACH ROW WHEN ((NOT (("old"."status" = 'streaming'::"text") AND ("new"."status" = 'streaming'::"text")))) EXECUTE FUNCTION "private"."feed_activity_changed"();


CREATE OR REPLACE TRIGGER "feed_messages_event" AFTER INSERT OR DELETE OR UPDATE ON "public"."feed_messages" FOR EACH ROW EXECUTE FUNCTION "private"."feed_messages_event"();


CREATE OR REPLACE TRIGGER "feed_messages_seq" BEFORE INSERT OR UPDATE ON "public"."feed_messages" FOR EACH ROW EXECUTE FUNCTION "private"."feed_messages_seq"();


CREATE OR REPLACE TRIGGER "feed_messages_set_updated_at" BEFORE UPDATE ON "public"."feed_messages" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "global_catalog_items_set_updated_at" BEFORE UPDATE ON "public"."global_catalog_items" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "member_onboardings_bindings" BEFORE INSERT OR UPDATE ON "public"."member_onboardings" FOR EACH ROW EXECUTE FUNCTION "private"."guard_onboarding_bindings"();


CREATE OR REPLACE TRIGGER "member_onboardings_updated" BEFORE UPDATE ON "public"."member_onboardings" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "project_comments_event" AFTER INSERT OR DELETE OR UPDATE ON "public"."project_comments" FOR EACH ROW EXECUTE FUNCTION "private"."project_comments_event"();


CREATE OR REPLACE TRIGGER "project_comments_seq" BEFORE INSERT OR UPDATE ON "public"."project_comments" FOR EACH ROW EXECUTE FUNCTION "private"."project_comments_seq"();


CREATE OR REPLACE TRIGGER "project_comments_set_updated_at" BEFORE UPDATE ON "public"."project_comments" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "project_members_onboarding_privacy" BEFORE INSERT OR DELETE OR UPDATE ON "public"."project_members" FOR EACH ROW EXECUTE FUNCTION "private"."guard_onboarding_project_member"();


CREATE OR REPLACE TRIGGER "project_topics_set_updated_at" BEFORE UPDATE ON "public"."project_topics" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "runtime_images_set_updated_at" BEFORE UPDATE ON "public"."runtime_images" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "runtime_tool_installs_set_updated_at" BEFORE UPDATE ON "public"."runtime_tool_installs" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "task_comments_event" AFTER INSERT OR DELETE OR UPDATE ON "public"."task_comments" FOR EACH ROW EXECUTE FUNCTION "private"."task_comments_event"();


CREATE OR REPLACE TRIGGER "task_comments_seq" BEFORE INSERT OR UPDATE ON "public"."task_comments" FOR EACH ROW EXECUTE FUNCTION "private"."task_comments_seq"();


CREATE OR REPLACE TRIGGER "task_comments_set_updated_at" BEFORE UPDATE ON "public"."task_comments" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "task_projects_set_updated_at" BEFORE UPDATE ON "public"."task_projects" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "task_tickets_set_updated_at" BEFORE UPDATE ON "public"."task_tickets" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "tenant_catalog_installs_set_updated_at" BEFORE UPDATE ON "public"."tenant_catalog_installs" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "tenant_members_onboarding_intent" AFTER INSERT ON "public"."tenant_members" FOR EACH ROW EXECUTE FUNCTION "private"."record_member_onboarding_intent"();


CREATE OR REPLACE TRIGGER "tenants_set_updated_at" BEFORE UPDATE ON "public"."tenants" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "workspace_runtime_secrets_set_updated_at" BEFORE UPDATE ON "public"."workspace_runtime_secrets" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "workspace_runtimes_set_updated_at" BEFORE UPDATE ON "public"."workspace_runtimes" FOR EACH ROW EXECUTE FUNCTION "public"."set_updated_at"();


CREATE OR REPLACE TRIGGER "workspace_runtimes_validate_active" BEFORE INSERT OR UPDATE ON "public"."workspace_runtimes" FOR EACH ROW EXECUTE FUNCTION "public"."validate_active_runtime_row"();


ALTER TABLE ONLY "public"."tenant_members"
    ADD CONSTRAINT "tenant_members_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."tenant_members"
    ADD CONSTRAINT "tenant_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agents"
    ADD CONSTRAINT "agents_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."chat_sessions"
    ADD CONSTRAINT "chat_sessions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."chat_sessions"
    ADD CONSTRAINT "chat_sessions_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."chat_sessions"
    ADD CONSTRAINT "chat_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."drive_objects"
    ADD CONSTRAINT "drive_objects_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."drive_objects"
    ADD CONSTRAINT "drive_objects_owner_agent_id_fkey" FOREIGN KEY ("owner_agent_id") REFERENCES "public"."agents"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."drive_objects"
    ADD CONSTRAINT "drive_objects_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."tenant_snapshots"
    ADD CONSTRAINT "tenant_snapshots_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."tenant_health"
    ADD CONSTRAINT "tenant_health_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."pending_approvals"
    ADD CONSTRAINT "pending_approvals_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."pending_approvals"
    ADD CONSTRAINT "pending_approvals_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."pending_approvals"
    ADD CONSTRAINT "pending_approvals_decider_fkey" FOREIGN KEY ("decider") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."agent_events"
    ADD CONSTRAINT "agent_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_events"
    ADD CONSTRAINT "agent_events_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."usage_rollups"
    ADD CONSTRAINT "usage_rollups_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."usage_rollups"
    ADD CONSTRAINT "usage_rollups_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."pending_approvals"
    ADD CONSTRAINT "pending_approvals_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "public"."chat_sessions"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."tenant_catalog_installs"
    ADD CONSTRAINT "tenant_catalog_installs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."tenant_catalog_installs"
    ADD CONSTRAINT "tenant_catalog_installs_catalog_item_id_fkey" FOREIGN KEY ("catalog_item_id") REFERENCES "public"."global_catalog_items"("id") ON DELETE RESTRICT;


ALTER TABLE ONLY "public"."drive_objects"
    ADD CONSTRAINT "drive_objects_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "public"."drive_objects"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."tenant_invitations"
    ADD CONSTRAINT "tenant_invitations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."tenant_invitations"
    ADD CONSTRAINT "tenant_invitations_invited_by_fkey" FOREIGN KEY ("invited_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."tenant_invitations"
    ADD CONSTRAINT "tenant_invitations_accepted_by_fkey" FOREIGN KEY ("accepted_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."task_tickets"
    ADD CONSTRAINT "task_tickets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."task_tickets"
    ADD CONSTRAINT "task_tickets_assignee_user_id_fkey" FOREIGN KEY ("assignee_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."task_tickets"
    ADD CONSTRAINT "task_tickets_assignee_agent_id_fkey" FOREIGN KEY ("assignee_agent_id") REFERENCES "public"."agents"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."task_tickets"
    ADD CONSTRAINT "task_tickets_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."task_tickets"
    ADD CONSTRAINT "task_tickets_linked_session_id_fkey" FOREIGN KEY ("linked_session_id") REFERENCES "public"."chat_sessions"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."task_comments"
    ADD CONSTRAINT "task_comments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."task_comments"
    ADD CONSTRAINT "task_comments_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "public"."task_tickets"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."task_comments"
    ADD CONSTRAINT "task_comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."task_comments"
    ADD CONSTRAINT "task_comments_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."task_tickets"
    ADD CONSTRAINT "task_tickets_watch_folder_id_fkey" FOREIGN KEY ("watch_folder_id") REFERENCES "public"."drive_objects"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."task_ticket_assignees"
    ADD CONSTRAINT "task_ticket_assignees_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."task_ticket_assignees"
    ADD CONSTRAINT "task_ticket_assignees_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "public"."task_tickets"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."task_ticket_assignees"
    ADD CONSTRAINT "task_ticket_assignees_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."task_ticket_assignees"
    ADD CONSTRAINT "task_ticket_assignees_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."workspace_runtimes"
    ADD CONSTRAINT "workspace_runtimes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."inbox_notifications"
    ADD CONSTRAINT "inbox_notifications_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."inbox_notifications"
    ADD CONSTRAINT "inbox_notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."background_agent_runs"
    ADD CONSTRAINT "background_agent_runs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."background_agent_runs"
    ADD CONSTRAINT "background_agent_runs_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."background_agent_runs"
    ADD CONSTRAINT "background_agent_runs_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "public"."chat_sessions"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."background_agent_runs"
    ADD CONSTRAINT "background_agent_runs_task_ticket_id_fkey" FOREIGN KEY ("task_ticket_id") REFERENCES "public"."task_tickets"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."background_agent_runs"
    ADD CONSTRAINT "background_agent_runs_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."background_agent_runs"
    ADD CONSTRAINT "background_agent_runs_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."runtime_tool_installs"
    ADD CONSTRAINT "runtime_tool_installs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."runtime_tool_installs"
    ADD CONSTRAINT "runtime_tool_installs_started_by_fkey" FOREIGN KEY ("started_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."chat_session_shares"
    ADD CONSTRAINT "chat_session_shares_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "public"."chat_sessions"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."chat_session_shares"
    ADD CONSTRAINT "chat_session_shares_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."chat_session_shares"
    ADD CONSTRAINT "chat_session_shares_shared_by_fkey" FOREIGN KEY ("shared_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."task_projects"
    ADD CONSTRAINT "task_projects_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."task_projects"
    ADD CONSTRAINT "task_projects_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."task_tickets"
    ADD CONSTRAINT "task_tickets_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."task_projects"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."drive_folder_shares"
    ADD CONSTRAINT "drive_folder_shares_object_id_fkey" FOREIGN KEY ("object_id") REFERENCES "public"."drive_objects"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."drive_folder_shares"
    ADD CONSTRAINT "drive_folder_shares_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."drive_folder_shares"
    ADD CONSTRAINT "drive_folder_shares_shared_by_fkey" FOREIGN KEY ("shared_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."workspace_runtime_secrets"
    ADD CONSTRAINT "workspace_runtime_secrets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."channel_connections"
    ADD CONSTRAINT "channel_connections_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_mcp_servers"
    ADD CONSTRAINT "agent_mcp_servers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agents"
    ADD CONSTRAINT "agents_source_agent_id_fkey" FOREIGN KEY ("source_agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."runtime_email_sends"
    ADD CONSTRAINT "runtime_email_sends_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."tenant_llm_oauth_creds"
    ADD CONSTRAINT "tenant_llm_oauth_creds_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agents"
    ADD CONSTRAINT "agents_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."agent_members"
    ADD CONSTRAINT "agent_members_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_members"
    ADD CONSTRAINT "agent_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_members"
    ADD CONSTRAINT "agent_members_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agents"
    ADD CONSTRAINT "agents_cloned_from_agent_id_fkey" FOREIGN KEY ("cloned_from_agent_id") REFERENCES "public"."agents"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."tenant_llm_oauth_creds"
    ADD CONSTRAINT "tenant_llm_oauth_creds_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_mcp_servers"
    ADD CONSTRAINT "agent_mcp_servers_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."embed_chain_members"
    ADD CONSTRAINT "embed_chain_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."embed_tickets"
    ADD CONSTRAINT "embed_tickets_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."embed_tickets"
    ADD CONSTRAINT "embed_tickets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."project_members"
    ADD CONSTRAINT "project_members_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."task_projects"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."project_members"
    ADD CONSTRAINT "project_members_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."project_members"
    ADD CONSTRAINT "project_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."embed_workspace_configs"
    ADD CONSTRAINT "embed_workspace_configs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."embed_chain_members"
    ADD CONSTRAINT "embed_chain_members_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."org_chart_layouts"
    ADD CONSTRAINT "org_chart_layouts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."org_chart_layouts"
    ADD CONSTRAINT "org_chart_layouts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."line_user_links"
    ADD CONSTRAINT "line_user_links_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."line_user_links"
    ADD CONSTRAINT "line_user_links_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."line_pairing_codes"
    ADD CONSTRAINT "line_pairing_codes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."line_pairing_codes"
    ADD CONSTRAINT "line_pairing_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."runtime_line_notifies"
    ADD CONSTRAINT "runtime_line_notifies_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."tenant_llm_oauth_creds"
    ADD CONSTRAINT "tenant_llm_oauth_creds_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."tenant_llm_oauth_creds"
    ADD CONSTRAINT "tenant_llm_oauth_creds_connected_by_user_id_fkey" FOREIGN KEY ("connected_by_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."agent_mcp_servers"
    ADD CONSTRAINT "agent_mcp_servers_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_mcp_servers"
    ADD CONSTRAINT "agent_mcp_servers_connected_by_user_id_fkey" FOREIGN KEY ("connected_by_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."agent_questions"
    ADD CONSTRAINT "agent_questions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_questions"
    ADD CONSTRAINT "agent_questions_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "public"."chat_sessions"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_questions"
    ADD CONSTRAINT "agent_questions_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."agent_questions"
    ADD CONSTRAINT "agent_questions_target_user_id_fkey" FOREIGN KEY ("target_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_questions"
    ADD CONSTRAINT "agent_questions_answered_by_fkey" FOREIGN KEY ("answered_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."project_comments"
    ADD CONSTRAINT "project_comments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."project_comments"
    ADD CONSTRAINT "project_comments_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."task_projects"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."project_comments"
    ADD CONSTRAINT "project_comments_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "public"."project_comments"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."project_comments"
    ADD CONSTRAINT "project_comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."project_comments"
    ADD CONSTRAINT "project_comments_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."project_comments"
    ADD CONSTRAINT "project_comments_resolved_by_fkey" FOREIGN KEY ("resolved_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."project_topics"
    ADD CONSTRAINT "project_topics_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."project_topics"
    ADD CONSTRAINT "project_topics_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."task_projects"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."project_topics"
    ADD CONSTRAINT "project_topics_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."workspace_skills"
    ADD CONSTRAINT "workspace_skills_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."workspace_skills"
    ADD CONSTRAINT "workspace_skills_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."workspace_skills"
    ADD CONSTRAINT "workspace_skills_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."task_comments"
    ADD CONSTRAINT "task_comments_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "public"."task_comments"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."line_followers"
    ADD CONSTRAINT "line_followers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."project_page_publications"
    ADD CONSTRAINT "project_page_publications_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."project_page_publications"
    ADD CONSTRAINT "project_page_publications_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."task_projects"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."project_page_publications"
    ADD CONSTRAINT "project_page_publications_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."observability_archive_partitions"
    ADD CONSTRAINT "observability_archive_partitions_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."background_run_log_archives"
    ADD CONSTRAINT "background_run_log_archives_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_channels"
    ADD CONSTRAINT "feed_channels_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_channels"
    ADD CONSTRAINT "feed_channels_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."feed_messages"
    ADD CONSTRAINT "feed_messages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_messages"
    ADD CONSTRAINT "feed_messages_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "public"."feed_channels"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_messages"
    ADD CONSTRAINT "feed_messages_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "public"."feed_messages"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_messages"
    ADD CONSTRAINT "feed_messages_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."feed_messages"
    ADD CONSTRAINT "feed_messages_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."feed_read_state"
    ADD CONSTRAINT "feed_read_state_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "public"."feed_channels"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_read_state"
    ADD CONSTRAINT "feed_read_state_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_read_state"
    ADD CONSTRAINT "feed_read_state_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_channel_members"
    ADD CONSTRAINT "feed_channel_members_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "public"."feed_channels"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_channel_members"
    ADD CONSTRAINT "feed_channel_members_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_channel_members"
    ADD CONSTRAINT "feed_channel_members_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."chat_session_read_state"
    ADD CONSTRAINT "chat_session_read_state_session_id_fkey" FOREIGN KEY ("session_id") REFERENCES "public"."chat_sessions"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."chat_session_read_state"
    ADD CONSTRAINT "chat_session_read_state_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."chat_session_read_state"
    ADD CONSTRAINT "chat_session_read_state_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_thread_read_state"
    ADD CONSTRAINT "feed_thread_read_state_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "public"."feed_messages"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_thread_read_state"
    ADD CONSTRAINT "feed_thread_read_state_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_thread_read_state"
    ADD CONSTRAINT "feed_thread_read_state_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_thread_read_state"
    ADD CONSTRAINT "feed_thread_read_state_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "public"."feed_channels"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_notification_preferences"
    ADD CONSTRAINT "feed_notification_preferences_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "public"."feed_channels"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_notification_preferences"
    ADD CONSTRAINT "feed_notification_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_notification_preferences"
    ADD CONSTRAINT "feed_notification_preferences_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_activity"
    ADD CONSTRAINT "feed_activity_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_activity"
    ADD CONSTRAINT "feed_activity_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."member_onboardings"
    ADD CONSTRAINT "member_onboardings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."member_onboardings"
    ADD CONSTRAINT "member_onboardings_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_channels"
    ADD CONSTRAINT "feed_channels_onboarding_owner_user_id_fkey" FOREIGN KEY ("onboarding_owner_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."drive_objects"
    ADD CONSTRAINT "drive_objects_onboarding_id_fkey" FOREIGN KEY ("onboarding_id") REFERENCES "public"."member_onboardings"("id");


ALTER TABLE ONLY "public"."member_presence"
    ADD CONSTRAINT "member_presence_membership_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "public"."tenant_members"("tenant_id", "user_id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."observability_daily_usage"
    ADD CONSTRAINT "observability_daily_usage_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."channel_user_links"
    ADD CONSTRAINT "channel_user_links_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."channel_user_links"
    ADD CONSTRAINT "channel_user_links_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."channel_pairing_codes"
    ADD CONSTRAINT "channel_pairing_codes_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."channel_pairing_codes"
    ADD CONSTRAINT "channel_pairing_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_channel_seqs"
    ADD CONSTRAINT "feed_channel_seqs_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "public"."feed_channels"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_events"
    ADD CONSTRAINT "feed_events_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "public"."feed_channels"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."feed_events"
    ADD CONSTRAINT "feed_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_turns"
    ADD CONSTRAINT "agent_turns_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_turns"
    ADD CONSTRAINT "agent_turns_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "public"."feed_channels"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_turns"
    ADD CONSTRAINT "agent_turns_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_turns"
    ADD CONSTRAINT "agent_turns_after_turn_id_fkey" FOREIGN KEY ("after_turn_id") REFERENCES "public"."agent_turns"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."agent_turns"
    ADD CONSTRAINT "agent_turns_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."agent_turn_inputs"
    ADD CONSTRAINT "agent_turn_inputs_turn_id_fkey" FOREIGN KEY ("turn_id") REFERENCES "public"."agent_turns"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_turns"
    ADD CONSTRAINT "agent_turns_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."task_projects"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_turns"
    ADD CONSTRAINT "agent_turns_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "public"."task_tickets"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."discussion_event_seqs"
    ADD CONSTRAINT "discussion_event_seqs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."discussion_event_seqs"
    ADD CONSTRAINT "discussion_event_seqs_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."task_projects"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."discussion_event_seqs"
    ADD CONSTRAINT "discussion_event_seqs_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "public"."task_tickets"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."discussion_events"
    ADD CONSTRAINT "discussion_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."discussion_events"
    ADD CONSTRAINT "discussion_events_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."task_projects"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."discussion_events"
    ADD CONSTRAINT "discussion_events_ticket_id_fkey" FOREIGN KEY ("ticket_id") REFERENCES "public"."task_tickets"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."workspace_file_publications"
    ADD CONSTRAINT "workspace_file_publications_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."workspace_file_publications"
    ADD CONSTRAINT "workspace_file_publications_tenant_id_owner_user_id_fkey" FOREIGN KEY ("tenant_id", "owner_user_id") REFERENCES "public"."tenant_members"("tenant_id", "user_id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_file_links"
    ADD CONSTRAINT "agent_file_links_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."data_deletion_jobs"
    ADD CONSTRAINT "data_deletion_jobs_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."data_deletion_jobs"
    ADD CONSTRAINT "data_deletion_jobs_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."tiktok_post_settings"
    ADD CONSTRAINT "tiktok_post_settings_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."tiktok_post_settings"
    ADD CONSTRAINT "tiktok_post_settings_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."tiktok_post_settings"
    ADD CONSTRAINT "tiktok_post_settings_approval_id_fkey" FOREIGN KEY ("approval_id") REFERENCES "public"."pending_approvals"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."tiktok_post_settings"
    ADD CONSTRAINT "tiktok_post_settings_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."tiktok_post_forms"
    ADD CONSTRAINT "tiktok_post_forms_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."tiktok_post_forms"
    ADD CONSTRAINT "tiktok_post_forms_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."tiktok_post_forms"
    ADD CONSTRAINT "tiktok_post_forms_submitted_by_fkey" FOREIGN KEY ("submitted_by") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."api_client_keys"
    ADD CONSTRAINT "api_client_keys_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."api_clients"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."api_client_computers"
    ADD CONSTRAINT "api_client_computers_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."api_clients"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."client_conversations"
    ADD CONSTRAINT "client_conversations_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."client_conversations"
    ADD CONSTRAINT "client_conversations_client_computer_id_fkey" FOREIGN KEY ("client_computer_id") REFERENCES "public"."api_client_computers"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."client_messages"
    ADD CONSTRAINT "client_messages_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."client_messages"
    ADD CONSTRAINT "client_messages_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "public"."client_conversations"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."client_messages"
    ADD CONSTRAINT "client_messages_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."client_events"
    ADD CONSTRAINT "client_events_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."api_clients"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."client_events"
    ADD CONSTRAINT "client_events_client_computer_id_fkey" FOREIGN KEY ("client_computer_id") REFERENCES "public"."api_client_computers"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."client_events"
    ADD CONSTRAINT "client_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."client_events"
    ADD CONSTRAINT "client_events_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "public"."client_conversations"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."agent_turns"
    ADD CONSTRAINT "agent_turns_client_conversation_id_fkey" FOREIGN KEY ("client_conversation_id") REFERENCES "public"."client_conversations"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."api_client_computers"
    ADD CONSTRAINT "api_client_computers_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "auth"."users"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."api_client_computers"
    ADD CONSTRAINT "api_client_computers_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE SET NULL;


ALTER TABLE ONLY "public"."client_card_links"
    ADD CONSTRAINT "client_card_links_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."api_clients"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."client_card_links"
    ADD CONSTRAINT "client_card_links_client_computer_id_fkey" FOREIGN KEY ("client_computer_id") REFERENCES "public"."api_client_computers"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."client_card_links"
    ADD CONSTRAINT "client_card_links_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."client_card_links"
    ADD CONSTRAINT "client_card_links_conversation_id_fkey" FOREIGN KEY ("conversation_id") REFERENCES "public"."client_conversations"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."client_card_links"
    ADD CONSTRAINT "client_card_links_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "public"."client_messages"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."client_card_links"
    ADD CONSTRAINT "client_card_links_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."client_turn_usage"
    ADD CONSTRAINT "client_turn_usage_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "public"."api_clients"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."specialist_setup_projects"
    ADD CONSTRAINT "specialist_setup_projects_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."specialist_setup_projects"
    ADD CONSTRAINT "specialist_setup_projects_agent_id_fkey" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."specialist_setup_projects"
    ADD CONSTRAINT "specialist_setup_projects_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "public"."task_projects"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."specialist_setup_projects"
    ADD CONSTRAINT "specialist_setup_projects_tenant_id_user_id_fkey" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "public"."tenant_members"("tenant_id", "user_id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."mac_link_requests"
    ADD CONSTRAINT "mac_link_requests_approved_user_id_fkey" FOREIGN KEY ("approved_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."mac_links"
    ADD CONSTRAINT "mac_links_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."account_file_shares"
    ADD CONSTRAINT "account_file_shares_owner_user_id_fkey" FOREIGN KEY ("owner_user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE ONLY "public"."mac_remote_tunnels"
    ADD CONSTRAINT "mac_remote_tunnels_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "auth"."users"("id") ON DELETE CASCADE;


ALTER TABLE "private"."task_run_notices_linked_2026_12_10" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "private"."task_ticket_projects_before_one_kind" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."account_file_shares" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_file_links" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_mcp_servers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_members" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "agent_members_own_read" ON "public"."agent_members" FOR SELECT TO "authenticated" USING ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) AND "public"."is_tenant_member"("tenant_id")));


ALTER TABLE "public"."agent_questions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "agent_questions_member_read" ON "public"."agent_questions" FOR SELECT TO "authenticated" USING (("public"."is_tenant_member"("tenant_id") AND ("target_user_id" = "auth"."uid"())));


ALTER TABLE "public"."agent_turn_inputs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agent_turns" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."agents" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "agents_member_read" ON "public"."agents" FOR SELECT TO "authenticated" USING (("public"."is_tenant_member"("tenant_id") AND (("owner_user_id" = "auth"."uid"()) OR ("cloneable" = true) OR ("run_visibility" = 'public'::"text") OR (("run_visibility" = 'admins'::"text") AND "public"."is_tenant_admin"("tenant_id")) OR (EXISTS ( SELECT 1
   FROM "public"."agent_members" "m"
  WHERE (("m"."agent_id" = "agents"."id") AND ("m"."user_id" = "auth"."uid"())))))));


ALTER TABLE "public"."api_client_computers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."api_client_keys" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."api_clients" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."background_agent_runs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."background_run_log_archives" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."channel_connections" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."channel_pairing_codes" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "channel_pairing_codes_self_read" ON "public"."channel_pairing_codes" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));


ALTER TABLE "public"."channel_user_links" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."chat_session_read_state" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "chat_session_read_state_own_select" ON "public"."chat_session_read_state" FOR SELECT TO "authenticated" USING ((("user_id" = "auth"."uid"()) AND "public"."is_tenant_member"("tenant_id")));


ALTER TABLE "public"."chat_session_shares" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "chat_session_shares_member_read" ON "public"."chat_session_shares" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."chat_sessions" "s"
  WHERE (("s"."id" = "chat_session_shares"."session_id") AND (("s"."user_id" = "auth"."uid"()) OR ("chat_session_shares"."user_id" = "auth"."uid"()))))));


ALTER TABLE "public"."chat_sessions" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "chat_sessions_member_read" ON "public"."chat_sessions" FOR SELECT TO "authenticated" USING ("private"."can_read_personal_chat"("tenant_id", "id"));


ALTER TABLE "public"."client_card_links" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."client_conversations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."client_events" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."client_messages" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."client_turn_usage" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."data_deletion_jobs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."discussion_event_seqs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."discussion_events" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "discussion_events_member_select" ON "public"."discussion_events" FOR SELECT TO "authenticated" USING ("private"."can_read_discussion_events"("tenant_id", "project_id", "ticket_id"));


ALTER TABLE "public"."drive_folder_shares" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "drive_folder_shares_member_read" ON "public"."drive_folder_shares" FOR SELECT TO "authenticated" USING ((EXISTS ( SELECT 1
   FROM "public"."drive_objects" "d"
  WHERE (("d"."id" = "drive_folder_shares"."object_id") AND (("d"."owner_user_id" = "auth"."uid"()) OR ("drive_folder_shares"."user_id" = "auth"."uid"()))))));


ALTER TABLE "public"."drive_objects" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "drive_objects_member_read" ON "public"."drive_objects" FOR SELECT TO "authenticated" USING ("private"."can_read_drive_object"("tenant_id", "id"));


CREATE POLICY "drive_objects_onboarding_owner" ON "public"."drive_objects" AS RESTRICTIVE TO "authenticated" USING ((("onboarding_id" IS NULL) OR (EXISTS ( SELECT 1
   FROM "public"."member_onboardings" "o"
  WHERE (("o"."id" = "drive_objects"."onboarding_id") AND ("o"."tenant_id" = "drive_objects"."tenant_id") AND ("o"."user_id" = "auth"."uid"())))))) WITH CHECK ((("onboarding_id" IS NULL) OR (EXISTS ( SELECT 1
   FROM "public"."member_onboardings" "o"
  WHERE (("o"."id" = "drive_objects"."onboarding_id") AND ("o"."tenant_id" = "drive_objects"."tenant_id") AND ("o"."user_id" = "auth"."uid"()))))));


ALTER TABLE "public"."embed_chain_members" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."embed_tickets" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."embed_workspace_configs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."feed_activity" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "feed_activity_own_select" ON "public"."feed_activity" FOR SELECT TO "authenticated" USING ((("user_id" = "auth"."uid"()) AND "public"."is_tenant_member"("tenant_id")));


ALTER TABLE "public"."feed_channel_members" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "feed_channel_members_scoped_select" ON "public"."feed_channel_members" FOR SELECT TO "authenticated" USING ("private"."can_access_feed_channel"("tenant_id", "channel_id"));


ALTER TABLE "public"."feed_channel_seqs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."feed_channels" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "feed_channels_onboarding_owner_read" ON "public"."feed_channels" AS RESTRICTIVE FOR SELECT TO "authenticated" USING ((("onboarding_owner_user_id" IS NULL) OR ("onboarding_owner_user_id" = "auth"."uid"())));


CREATE POLICY "feed_channels_scoped_select" ON "public"."feed_channels" FOR SELECT TO "authenticated" USING (("public"."is_tenant_member"("tenant_id") AND (("visibility" = 'public'::"text") OR (EXISTS ( SELECT 1
   FROM "public"."feed_channel_members" "fm"
  WHERE (("fm"."tenant_id" = "feed_channels"."tenant_id") AND ("fm"."channel_id" = "feed_channels"."id") AND ("fm"."member_kind" = 'user'::"text") AND ("fm"."user_id" = "auth"."uid"())))))));


ALTER TABLE "public"."feed_events" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "feed_events_member_select" ON "public"."feed_events" FOR SELECT TO "authenticated" USING ("private"."can_access_feed_channel"("tenant_id", "channel_id"));


ALTER TABLE "public"."feed_messages" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "feed_messages_scoped_select" ON "public"."feed_messages" FOR SELECT TO "authenticated" USING ("private"."can_access_feed_channel"("tenant_id", "channel_id"));


ALTER TABLE "public"."feed_notification_preferences" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "feed_preferences_own_select" ON "public"."feed_notification_preferences" FOR SELECT TO "authenticated" USING ((("user_id" = "auth"."uid"()) AND "private"."can_access_feed_channel"("tenant_id", "channel_id")));


ALTER TABLE "public"."feed_read_state" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "feed_read_state_own_select" ON "public"."feed_read_state" FOR SELECT TO "authenticated" USING ((("user_id" = "auth"."uid"()) AND "private"."can_access_feed_channel"("tenant_id", "channel_id")));


CREATE POLICY "feed_thread_read_own_select" ON "public"."feed_thread_read_state" FOR SELECT TO "authenticated" USING ((("user_id" = "auth"."uid"()) AND "private"."can_access_feed_channel"("tenant_id", "channel_id")));


ALTER TABLE "public"."feed_thread_read_state" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."file_share_reports" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."global_catalog_items" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "global_catalog_items_authenticated_read" ON "public"."global_catalog_items" FOR SELECT TO "authenticated" USING (("disabled" = false));


ALTER TABLE "public"."inbox_notifications" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "inbox_notifications_owner_select" ON "public"."inbox_notifications" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));


ALTER TABLE "public"."line_followers" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."line_pairing_codes" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "line_pairing_codes_self_read" ON "public"."line_pairing_codes" FOR SELECT TO "authenticated" USING (("user_id" = "auth"."uid"()));


ALTER TABLE "public"."line_user_links" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."mac_cloud_link" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."mac_link_requests" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."mac_links" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."mac_remote_tunnels" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."member_onboardings" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "member_onboardings_owner_read" ON "public"."member_onboardings" FOR SELECT TO "authenticated" USING ((("user_id" = "auth"."uid"()) AND "public"."is_tenant_member"("tenant_id")));


ALTER TABLE "public"."member_presence" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."observability_archive_partitions" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."observability_daily_usage" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."org_chart_layouts" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "org_chart_layouts_own_read" ON "public"."org_chart_layouts" FOR SELECT TO "authenticated" USING ((("user_id" = ( SELECT "auth"."uid"() AS "uid")) AND "public"."is_tenant_member"("tenant_id")));


ALTER TABLE "public"."pending_approvals" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "pending_approvals_member_read" ON "public"."pending_approvals" FOR SELECT TO "authenticated" USING ("private"."can_read_personal_chat"("tenant_id", "session_id"));


ALTER TABLE "public"."project_comments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "project_comments_scoped_select" ON "public"."project_comments" FOR SELECT TO "authenticated" USING ("private"."can_access_project"("tenant_id", "project_id"));


ALTER TABLE "public"."project_members" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "project_members_member_read" ON "public"."project_members" FOR SELECT TO "authenticated" USING (("public"."is_tenant_member"("tenant_id") AND "private"."is_project_member"("tenant_id", "project_id")));


CREATE POLICY "project_members_onboarding_owner" ON "public"."project_members" AS RESTRICTIVE TO "authenticated" USING ("private"."can_access_onboarding_project"("tenant_id", "project_id")) WITH CHECK ("private"."can_access_onboarding_project"("tenant_id", "project_id"));


ALTER TABLE "public"."project_page_publications" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "project_page_publications_scoped_select" ON "public"."project_page_publications" FOR SELECT TO "authenticated" USING ("private"."can_access_project"("tenant_id", "project_id"));


ALTER TABLE "public"."project_topics" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "project_topics_scoped_select" ON "public"."project_topics" FOR SELECT TO "authenticated" USING ("private"."can_access_project"("tenant_id", "project_id"));


ALTER TABLE "public"."runtime_email_sends" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."runtime_images" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."runtime_line_notifies" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."runtime_tool_installs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."slack_config_tokens" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."specialist_setup_projects" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."task_comments" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "task_comments_scoped_select" ON "public"."task_comments" FOR SELECT TO "authenticated" USING ("private"."can_access_task_ticket"("tenant_id", "ticket_id"));


ALTER TABLE "public"."task_projects" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "task_projects_member_read" ON "public"."task_projects" FOR SELECT TO "authenticated" USING (("public"."is_tenant_member"("tenant_id") AND "private"."is_project_member"("tenant_id", "id")));


CREATE POLICY "task_projects_onboarding_owner" ON "public"."task_projects" AS RESTRICTIVE TO "authenticated" USING ("private"."can_access_onboarding_project"("tenant_id", "id")) WITH CHECK ("private"."can_access_onboarding_project"("tenant_id", "id"));


ALTER TABLE "public"."task_ticket_assignees" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "task_ticket_assignees_scoped_select" ON "public"."task_ticket_assignees" FOR SELECT TO "authenticated" USING ("private"."can_access_task_ticket"("tenant_id", "ticket_id"));


ALTER TABLE "public"."task_tickets" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "task_tickets_onboarding_owner" ON "public"."task_tickets" AS RESTRICTIVE TO "authenticated" USING ("private"."can_access_onboarding_project"("tenant_id", "project_id")) WITH CHECK ("private"."can_access_onboarding_project"("tenant_id", "project_id"));


CREATE POLICY "task_tickets_scoped_select" ON "public"."task_tickets" FOR SELECT TO "authenticated" USING ("private"."can_access_task_ticket"("tenant_id", "id"));


ALTER TABLE "public"."tenant_catalog_installs" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."tenant_health" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "tenant_health_member_read" ON "public"."tenant_health" FOR SELECT TO "authenticated" USING ("public"."is_tenant_member"("tenant_id"));


ALTER TABLE "public"."tenant_invitations" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."tenant_members" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "tenant_members_self_read" ON "public"."tenant_members" FOR SELECT TO "authenticated" USING ("public"."is_tenant_member"("tenant_id"));


ALTER TABLE "public"."tenant_snapshots" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."tenants" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "tenants_member_read" ON "public"."tenants" FOR SELECT TO "authenticated" USING ("public"."is_tenant_member"("id"));


ALTER TABLE "public"."tiktok_post_forms" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."tiktok_post_settings" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."usage_rollups" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."workspace_file_publications" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."workspace_runtime_secrets" ENABLE ROW LEVEL SECURITY;


ALTER TABLE "public"."workspace_runtimes" ENABLE ROW LEVEL SECURITY;


CREATE POLICY "workspace_runtimes_member_read" ON "public"."workspace_runtimes" FOR SELECT TO "authenticated" USING ("public"."is_tenant_member"("tenant_id"));


ALTER TABLE "public"."workspace_skills" ENABLE ROW LEVEL SECURITY;


ALTER PUBLICATION "supabase_realtime" OWNER TO "postgres";


ALTER PUBLICATION "supabase_realtime" ADD TABLE ONLY "public"."feed_activity";


GRANT USAGE ON SCHEMA "feed_search" TO "service_role";


GRANT USAGE ON SCHEMA "private" TO "authenticated";


GRANT USAGE ON SCHEMA "public" TO "postgres";
GRANT USAGE ON SCHEMA "public" TO "anon";
GRANT USAGE ON SCHEMA "public" TO "authenticated";
GRANT USAGE ON SCHEMA "public" TO "service_role";


GRANT ALL ON FUNCTION "public"."citextin"("cstring") TO "postgres";
GRANT ALL ON FUNCTION "public"."citextin"("cstring") TO "anon";
GRANT ALL ON FUNCTION "public"."citextin"("cstring") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citextin"("cstring") TO "service_role";


GRANT ALL ON FUNCTION "public"."citextout"("public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."citextout"("public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."citextout"("public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citextout"("public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."citextrecv"("internal") TO "postgres";
GRANT ALL ON FUNCTION "public"."citextrecv"("internal") TO "anon";
GRANT ALL ON FUNCTION "public"."citextrecv"("internal") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citextrecv"("internal") TO "service_role";


GRANT ALL ON FUNCTION "public"."citextsend"("public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."citextsend"("public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."citextsend"("public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citextsend"("public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."citext"(boolean) TO "postgres";
GRANT ALL ON FUNCTION "public"."citext"(boolean) TO "anon";
GRANT ALL ON FUNCTION "public"."citext"(boolean) TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext"(boolean) TO "service_role";


GRANT ALL ON FUNCTION "public"."citext"(character) TO "postgres";
GRANT ALL ON FUNCTION "public"."citext"(character) TO "anon";
GRANT ALL ON FUNCTION "public"."citext"(character) TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext"(character) TO "service_role";


GRANT ALL ON FUNCTION "public"."citext"("inet") TO "postgres";
GRANT ALL ON FUNCTION "public"."citext"("inet") TO "anon";
GRANT ALL ON FUNCTION "public"."citext"("inet") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext"("inet") TO "service_role";


REVOKE ALL ON FUNCTION "private"."agent_turn_adopt"("p_turn" "uuid") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."agent_turn_conversation_key"("p_surface" "text", "p_channel" "uuid", "p_project" "uuid", "p_anchor_kind" "text", "p_anchor_ref" "text", "p_ticket" "uuid", "p_client_conversation" "uuid") FROM PUBLIC;


GRANT ALL ON TABLE "public"."agent_turns" TO "service_role";


REVOKE ALL ON FUNCTION "private"."agent_turn_close_cards"("p_turn" "public"."agent_turns", "p_status" "text", "p_interrupted" boolean) FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."agent_turn_delivery_json"("p_turn" "uuid") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."agent_turn_finish"("p_turn" "uuid", "p_status" "text", "p_error" "text", "p_failure_body" "text") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."agent_turn_has_messages"("p_turn" "public"."agent_turns") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."agent_turn_insert"("p_like" "public"."agent_turns", "p_trigger" "uuid", "p_after" "uuid", "p_status" "text", "p_requested_by" "uuid", "p_depth" integer) FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."agent_turn_json"("p_turn" "uuid") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."agent_turn_message"("p_surface" "text", "p_message" "uuid") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."agent_turn_message_exists"("p_surface" "text", "p_message" "uuid") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."agent_turn_note"("p_turn" "uuid") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."agent_turns_open"("p_like" "public"."agent_turns", "p_message" "uuid", "p_agents" "jsonb", "p_requested_by" "uuid", "p_depth" integer) FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."api_client_computers_status"() FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."bump_feed_activity"("p_tenant" "uuid", "p_channel" "uuid", "p_user" "uuid") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."can_access_feed_channel"("p_tenant_id" "uuid", "p_channel_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."can_access_feed_channel"("p_tenant_id" "uuid", "p_channel_id" "uuid") TO "authenticated";


REVOKE ALL ON FUNCTION "private"."can_access_onboarding_project"("p_tenant_id" "uuid", "p_project_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."can_access_onboarding_project"("p_tenant_id" "uuid", "p_project_id" "uuid") TO "authenticated";


REVOKE ALL ON FUNCTION "private"."can_access_project"("p_tenant_id" "uuid", "p_project_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."can_access_project"("p_tenant_id" "uuid", "p_project_id" "uuid") TO "authenticated";


REVOKE ALL ON FUNCTION "private"."can_access_task_ticket"("p_tenant_id" "uuid", "p_ticket_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."can_access_task_ticket"("p_tenant_id" "uuid", "p_ticket_id" "uuid") TO "authenticated";


REVOKE ALL ON FUNCTION "private"."can_delete_task_ticket"("p_tenant_id" "uuid", "p_ticket_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."can_delete_task_ticket"("p_tenant_id" "uuid", "p_ticket_id" "uuid") TO "authenticated";


REVOKE ALL ON FUNCTION "private"."can_read_chat_topic"("p_topic" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."can_read_chat_topic"("p_topic" "text") TO "authenticated";


REVOKE ALL ON FUNCTION "private"."can_read_discussion_events"("p_tenant" "uuid", "p_project" "uuid", "p_ticket" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."can_read_discussion_events"("p_tenant" "uuid", "p_project" "uuid", "p_ticket" "uuid") TO "authenticated";


REVOKE ALL ON FUNCTION "private"."can_read_discussion_topic"("p_topic" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."can_read_discussion_topic"("p_topic" "text") TO "authenticated";


REVOKE ALL ON FUNCTION "private"."can_read_drive_object"("p_tenant_id" "uuid", "p_object_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."can_read_drive_object"("p_tenant_id" "uuid", "p_object_id" "uuid") TO "authenticated";


REVOKE ALL ON FUNCTION "private"."can_read_feed_group_topic"("p_topic" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."can_read_feed_group_topic"("p_topic" "text") TO "authenticated";


REVOKE ALL ON FUNCTION "private"."can_read_personal_chat"("p_tenant_id" "uuid", "p_session_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."can_read_personal_chat"("p_tenant_id" "uuid", "p_session_id" "uuid") TO "authenticated";


REVOKE ALL ON FUNCTION "private"."client_append_event"("p_conversation" "uuid", "p_type" "text", "p_turn" "uuid", "p_message" "uuid") FROM PUBLIC;


GRANT ALL ON TABLE "public"."client_messages" TO "service_role";


REVOKE ALL ON FUNCTION "private"."client_message_payload"("m" "public"."client_messages") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."client_messages_event"() FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."client_turn_ended_event"("p_turn" "public"."agent_turns") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."client_turn_usage_json"("p_turn" "uuid") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."discussion_append_event"("p_stream" "text", "p_tenant" "uuid", "p_project" "uuid", "p_ticket" "uuid", "p_type" "text", "p_message" "uuid", "p_turn" "uuid", "p_payload" "jsonb") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."discussion_events_broadcast"() FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."discussion_next_seq"("p_stream" "text", "p_tenant" "uuid", "p_project" "uuid", "p_ticket" "uuid") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."feed_activity_changed"() FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."feed_append_event"("p_tenant" "uuid", "p_channel" "uuid", "p_type" "text", "p_message" "uuid", "p_turn" "uuid", "p_payload" "jsonb") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."feed_events_broadcast"() FROM PUBLIC;


GRANT SELECT,MAINTAIN ON TABLE "public"."feed_messages" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."feed_messages" TO "authenticated";
GRANT ALL ON TABLE "public"."feed_messages" TO "service_role";


REVOKE ALL ON FUNCTION "private"."feed_message_payload"("m" "public"."feed_messages") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."feed_messages_event"() FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."feed_messages_seq"() FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."feed_next_seq"("p_channel" "uuid") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."feed_turns_enabled"("p_channel" "uuid") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."is_project_member"("p_tenant_id" "uuid", "p_project_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "private"."is_project_member"("p_tenant_id" "uuid", "p_project_id" "uuid") TO "authenticated";


GRANT SELECT,MAINTAIN ON TABLE "public"."project_comments" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."project_comments" TO "authenticated";
GRANT ALL ON TABLE "public"."project_comments" TO "service_role";


REVOKE ALL ON FUNCTION "private"."project_comment_payload"("c" "public"."project_comments") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."project_comments_event"() FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."project_comments_seq"() FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."project_turns_enabled"("p_project" "uuid") FROM PUBLIC;


GRANT SELECT,MAINTAIN ON TABLE "public"."task_comments" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."task_comments" TO "authenticated";
GRANT ALL ON TABLE "public"."task_comments" TO "service_role";


REVOKE ALL ON FUNCTION "private"."task_comment_payload"("c" "public"."task_comments") FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."task_comments_event"() FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."task_comments_seq"() FROM PUBLIC;


REVOKE ALL ON FUNCTION "private"."ticket_turns_enabled"("p_ticket" "uuid") FROM PUBLIC;


REVOKE ALL ON FUNCTION "public"."agent_turn_cancel"("p_turn" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."agent_turn_cancel"("p_turn" "uuid") TO "service_role";


REVOKE ALL ON FUNCTION "public"."agent_turn_chain"("p_turn" "uuid", "p_body" "text", "p_agents" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."agent_turn_chain"("p_turn" "uuid", "p_body" "text", "p_agents" "jsonb") TO "service_role";


REVOKE ALL ON FUNCTION "public"."agent_turn_complete"("p_turn" "uuid", "p_outcome" "text", "p_error" "text", "p_failure_body" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."agent_turn_complete"("p_turn" "uuid", "p_outcome" "text", "p_error" "text", "p_failure_body" "text") TO "service_role";


REVOKE ALL ON FUNCTION "public"."agent_turn_delivered"("p_turn" "uuid", "p_message_ids" "uuid"[], "p_lease_seconds" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."agent_turn_delivered"("p_turn" "uuid", "p_message_ids" "uuid"[], "p_lease_seconds" integer) TO "service_role";


REVOKE ALL ON FUNCTION "public"."agent_turn_delivery_failed"("p_turn" "uuid", "p_error" "text", "p_retry_seconds" integer, "p_max_attempts" integer, "p_failure_body" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."agent_turn_delivery_failed"("p_turn" "uuid", "p_error" "text", "p_retry_seconds" integer, "p_max_attempts" integer, "p_failure_body" "text") TO "service_role";


REVOKE ALL ON FUNCTION "public"."agent_turn_extend_lease"("p_turn" "uuid", "p_lease_seconds" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."agent_turn_extend_lease"("p_turn" "uuid", "p_lease_seconds" integer) TO "service_role";


REVOKE ALL ON FUNCTION "public"."agent_turn_heartbeat"("p_turn" "uuid", "p_lease_seconds" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."agent_turn_heartbeat"("p_turn" "uuid", "p_lease_seconds" integer) TO "service_role";


REVOKE ALL ON FUNCTION "public"."agent_turn_redeliver"("p_turn" "uuid", "p_max_redeliveries" integer, "p_error" "text", "p_failure_body" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."agent_turn_redeliver"("p_turn" "uuid", "p_max_redeliveries" integer, "p_error" "text", "p_failure_body" "text") TO "service_role";


REVOKE ALL ON FUNCTION "public"."agent_turn_retry"("p_turn" "uuid", "p_user" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."agent_turn_retry"("p_turn" "uuid", "p_user" "uuid") TO "service_role";


REVOKE ALL ON FUNCTION "public"."agent_turn_split"("p_turn" "uuid", "p_message" "uuid", "p_lease_seconds" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."agent_turn_split"("p_turn" "uuid", "p_message" "uuid", "p_lease_seconds" integer) TO "service_role";


REVOKE ALL ON FUNCTION "public"."agent_turns_claim"("p_limit" integer, "p_claim_seconds" integer, "p_tenant_cap" integer, "p_tenant" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."agent_turns_claim"("p_limit" integer, "p_claim_seconds" integer, "p_tenant_cap" integer, "p_tenant" "uuid") TO "service_role";


REVOKE ALL ON FUNCTION "public"."agent_turns_claim_expired"("p_limit" integer, "p_claim_seconds" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."agent_turns_claim_expired"("p_limit" integer, "p_claim_seconds" integer) TO "service_role";


GRANT ALL ON FUNCTION "public"."chat_sessions_bump_last_reply_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."chat_sessions_bump_last_reply_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."chat_sessions_bump_last_reply_at"() TO "service_role";


GRANT ALL ON FUNCTION "public"."citext_cmp"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."citext_cmp"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."citext_cmp"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext_cmp"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."citext_eq"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."citext_eq"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."citext_eq"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext_eq"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."citext_ge"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."citext_ge"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."citext_ge"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext_ge"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."citext_gt"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."citext_gt"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."citext_gt"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext_gt"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."citext_hash"("public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."citext_hash"("public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."citext_hash"("public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext_hash"("public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."citext_hash_extended"("public"."citext", bigint) TO "postgres";
GRANT ALL ON FUNCTION "public"."citext_hash_extended"("public"."citext", bigint) TO "anon";
GRANT ALL ON FUNCTION "public"."citext_hash_extended"("public"."citext", bigint) TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext_hash_extended"("public"."citext", bigint) TO "service_role";


GRANT ALL ON FUNCTION "public"."citext_larger"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."citext_larger"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."citext_larger"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext_larger"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."citext_le"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."citext_le"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."citext_le"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext_le"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."citext_lt"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."citext_lt"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."citext_lt"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext_lt"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."citext_ne"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."citext_ne"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."citext_ne"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext_ne"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."citext_pattern_cmp"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."citext_pattern_cmp"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."citext_pattern_cmp"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext_pattern_cmp"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."citext_pattern_ge"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."citext_pattern_ge"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."citext_pattern_ge"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext_pattern_ge"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."citext_pattern_gt"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."citext_pattern_gt"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."citext_pattern_gt"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext_pattern_gt"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."citext_pattern_le"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."citext_pattern_le"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."citext_pattern_le"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext_pattern_le"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."citext_pattern_lt"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."citext_pattern_lt"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."citext_pattern_lt"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext_pattern_lt"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."citext_smaller"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."citext_smaller"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."citext_smaller"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."citext_smaller"("public"."citext", "public"."citext") TO "service_role";


REVOKE ALL ON FUNCTION "public"."client_card_settle"("p_link" "uuid", "p_account" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."client_card_settle"("p_link" "uuid", "p_account" "text") TO "service_role";


REVOKE ALL ON FUNCTION "public"."client_card_start"("p_link" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."client_card_start"("p_link" "uuid") TO "service_role";


REVOKE ALL ON FUNCTION "public"."client_computer_claim"("p_client" "uuid", "p_mode" "text", "p_external_id" "text", "p_name" "text", "p_locale" "text", "p_owner_email" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."client_computer_claim"("p_client" "uuid", "p_mode" "text", "p_external_id" "text", "p_name" "text", "p_locale" "text", "p_owner_email" "text") TO "service_role";


REVOKE ALL ON FUNCTION "public"."client_computer_event"("p_computer" "uuid", "p_type" "text", "p_payload" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."client_computer_event"("p_computer" "uuid", "p_type" "text", "p_payload" "jsonb") TO "service_role";


REVOKE ALL ON FUNCTION "public"."client_computer_tenant"("p_computer" "uuid", "p_slug" "text", "p_name" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."client_computer_tenant"("p_computer" "uuid", "p_slug" "text", "p_name" "text") TO "service_role";


REVOKE ALL ON FUNCTION "public"."client_event_settle"("p_event" "uuid", "p_delivered" boolean, "p_error" "text", "p_retry_seconds" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."client_event_settle"("p_event" "uuid", "p_delivered" boolean, "p_error" "text", "p_retry_seconds" integer) TO "service_role";


REVOKE ALL ON FUNCTION "public"."client_events_claim"("p_limit" integer, "p_claim_seconds" integer, "p_conversation" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."client_events_claim"("p_limit" integer, "p_claim_seconds" integer, "p_conversation" "uuid") TO "service_role";


REVOKE ALL ON FUNCTION "public"."client_events_prune"("p_before" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."client_events_prune"("p_before" timestamp with time zone) TO "service_role";


REVOKE ALL ON FUNCTION "public"."client_post_message"("p_computer" "uuid", "p_conversation" "text", "p_kind" "text", "p_title" "text", "p_message" "text", "p_author" "text", "p_author_name" "text", "p_body" "text", "p_sent_at" timestamp with time zone, "p_recent" "jsonb", "p_attachments" "jsonb", "p_agents" "jsonb", "p_locale" "text", "p_model" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."client_post_message"("p_computer" "uuid", "p_conversation" "text", "p_kind" "text", "p_title" "text", "p_message" "text", "p_author" "text", "p_author_name" "text", "p_body" "text", "p_sent_at" timestamp with time zone, "p_recent" "jsonb", "p_attachments" "jsonb", "p_agents" "jsonb", "p_locale" "text", "p_model" "text") TO "service_role";


REVOKE ALL ON FUNCTION "public"."client_usage_summary"("p_client" "uuid", "p_mode" "text", "p_from" timestamp with time zone, "p_to" timestamp with time zone, "p_group" "text", "p_computer" "uuid", "p_conversation" "text", "p_agent" "text", "p_author" "text", "p_timezone" "text", "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."client_usage_summary"("p_client" "uuid", "p_mode" "text", "p_from" timestamp with time zone, "p_to" timestamp with time zone, "p_group" "text", "p_computer" "uuid", "p_conversation" "text", "p_agent" "text", "p_author" "text", "p_timezone" "text", "p_limit" integer) TO "service_role";


REVOKE ALL ON FUNCTION "public"."discussion_events_prune"("p_before" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."discussion_events_prune"("p_before" timestamp with time zone) TO "service_role";


GRANT ALL ON FUNCTION "public"."embed_frame_ancestors"("p_slug" "text") TO "anon";
GRANT ALL ON FUNCTION "public"."embed_frame_ancestors"("p_slug" "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."embed_frame_ancestors"("p_slug" "text") TO "service_role";


REVOKE ALL ON FUNCTION "public"."feed_agent_message_put"("p_turn" "uuid", "p_message" "uuid", "p_body" "text", "p_card" "jsonb", "p_final" boolean, "p_lease_seconds" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."feed_agent_message_put"("p_turn" "uuid", "p_message" "uuid", "p_body" "text", "p_card" "jsonb", "p_final" boolean, "p_lease_seconds" integer) TO "service_role";


REVOKE ALL ON FUNCTION "public"."feed_events_prune"("p_before" timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."feed_events_prune"("p_before" timestamp with time zone) TO "service_role";


REVOKE ALL ON FUNCTION "public"."feed_message_turns"("p_message" "uuid", "p_agents" "jsonb", "p_requested_by" "uuid", "p_locale" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."feed_message_turns"("p_message" "uuid", "p_agents" "jsonb", "p_requested_by" "uuid", "p_locale" "text") TO "service_role";


REVOKE ALL ON FUNCTION "public"."feed_navigation_state"("p_tenant" "uuid", "p_user" "uuid", "p_channels" "uuid"[]) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."feed_navigation_state"("p_tenant" "uuid", "p_user" "uuid", "p_channels" "uuid"[]) TO "service_role";


REVOKE ALL ON FUNCTION "public"."feed_post_message"("p_tenant" "uuid", "p_channel" "uuid", "p_author" "uuid", "p_message_id" "uuid", "p_parent" "uuid", "p_body" "text", "p_agents" "jsonb", "p_locale" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."feed_post_message"("p_tenant" "uuid", "p_channel" "uuid", "p_author" "uuid", "p_message_id" "uuid", "p_parent" "uuid", "p_body" "text", "p_agents" "jsonb", "p_locale" "text") TO "service_role";


REVOKE ALL ON FUNCTION "public"."feed_thread_inbox"("p_tenant" "uuid", "p_user" "uuid", "p_channels" "uuid"[], "p_before" timestamp with time zone, "p_before_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."feed_thread_inbox"("p_tenant" "uuid", "p_user" "uuid", "p_channels" "uuid"[], "p_before" timestamp with time zone, "p_before_id" "uuid") TO "service_role";


REVOKE ALL ON FUNCTION "public"."is_tenant_admin"("t" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_tenant_admin"("t" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."is_tenant_admin"("t" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_tenant_admin"("t" "uuid") TO "service_role";


REVOKE ALL ON FUNCTION "public"."is_tenant_member"("t" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."is_tenant_member"("t" "uuid") TO "anon";
GRANT ALL ON FUNCTION "public"."is_tenant_member"("t" "uuid") TO "authenticated";
GRANT ALL ON FUNCTION "public"."is_tenant_member"("t" "uuid") TO "service_role";


REVOKE ALL ON FUNCTION "public"."list_project_chats"("p_tenant_id" "uuid", "p_user_id" "uuid", "p_project_id" "uuid", "p_limit" integer, "p_offset" integer, "p_search" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."list_project_chats"("p_tenant_id" "uuid", "p_user_id" "uuid", "p_project_id" "uuid", "p_limit" integer, "p_offset" integer, "p_search" "text") TO "service_role";


REVOKE ALL ON FUNCTION "public"."mark_feed_visible"("p_tenant" "uuid", "p_user" "uuid", "p_channel" "uuid", "p_message" "uuid", "p_parent" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."mark_feed_visible"("p_tenant" "uuid", "p_user" "uuid", "p_channel" "uuid", "p_message" "uuid", "p_parent" "uuid") TO "service_role";


REVOKE ALL ON FUNCTION "public"."member_presence_snapshot"("p_tenant" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."member_presence_snapshot"("p_tenant" "uuid") TO "service_role";


REVOKE ALL ON FUNCTION "public"."member_presence_touch"("p_tenant" "uuid", "p_user" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."member_presence_touch"("p_tenant" "uuid", "p_user" "uuid") TO "service_role";


REVOKE ALL ON FUNCTION "public"."project_post_comment"("p_tenant" "uuid", "p_project" "uuid", "p_anchor_kind" "text", "p_anchor_ref" "text", "p_author" "uuid", "p_message_id" "uuid", "p_parent" "uuid", "p_body" "text", "p_agents" "jsonb", "p_locale" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."project_post_comment"("p_tenant" "uuid", "p_project" "uuid", "p_anchor_kind" "text", "p_anchor_ref" "text", "p_author" "uuid", "p_message_id" "uuid", "p_parent" "uuid", "p_body" "text", "p_agents" "jsonb", "p_locale" "text") TO "service_role";


REVOKE ALL ON FUNCTION "public"."record_serverless_usage"("p_tenant_id" "uuid", "p_agent_id" "uuid", "p_window_start" timestamp with time zone, "p_window_end" timestamp with time zone, "p_tokens_in" bigint, "p_tokens_out" bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."record_serverless_usage"("p_tenant_id" "uuid", "p_agent_id" "uuid", "p_window_start" timestamp with time zone, "p_window_end" timestamp with time zone, "p_tokens_in" bigint, "p_tokens_out" bigint) TO "service_role";


GRANT ALL ON FUNCTION "public"."regexp_match"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."regexp_match"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."regexp_match"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."regexp_match"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."regexp_match"("public"."citext", "public"."citext", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."regexp_match"("public"."citext", "public"."citext", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."regexp_match"("public"."citext", "public"."citext", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."regexp_match"("public"."citext", "public"."citext", "text") TO "service_role";


GRANT ALL ON FUNCTION "public"."regexp_matches"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."regexp_matches"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."regexp_matches"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."regexp_matches"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."regexp_matches"("public"."citext", "public"."citext", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."regexp_matches"("public"."citext", "public"."citext", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."regexp_matches"("public"."citext", "public"."citext", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."regexp_matches"("public"."citext", "public"."citext", "text") TO "service_role";


GRANT ALL ON FUNCTION "public"."regexp_replace"("public"."citext", "public"."citext", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."regexp_replace"("public"."citext", "public"."citext", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."regexp_replace"("public"."citext", "public"."citext", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."regexp_replace"("public"."citext", "public"."citext", "text") TO "service_role";


GRANT ALL ON FUNCTION "public"."regexp_replace"("public"."citext", "public"."citext", "text", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."regexp_replace"("public"."citext", "public"."citext", "text", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."regexp_replace"("public"."citext", "public"."citext", "text", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."regexp_replace"("public"."citext", "public"."citext", "text", "text") TO "service_role";


GRANT ALL ON FUNCTION "public"."regexp_split_to_array"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."regexp_split_to_array"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."regexp_split_to_array"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."regexp_split_to_array"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."regexp_split_to_array"("public"."citext", "public"."citext", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."regexp_split_to_array"("public"."citext", "public"."citext", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."regexp_split_to_array"("public"."citext", "public"."citext", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."regexp_split_to_array"("public"."citext", "public"."citext", "text") TO "service_role";


GRANT ALL ON FUNCTION "public"."regexp_split_to_table"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."regexp_split_to_table"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."regexp_split_to_table"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."regexp_split_to_table"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."regexp_split_to_table"("public"."citext", "public"."citext", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."regexp_split_to_table"("public"."citext", "public"."citext", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."regexp_split_to_table"("public"."citext", "public"."citext", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."regexp_split_to_table"("public"."citext", "public"."citext", "text") TO "service_role";


GRANT ALL ON FUNCTION "public"."replace"("public"."citext", "public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."replace"("public"."citext", "public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."replace"("public"."citext", "public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."replace"("public"."citext", "public"."citext", "public"."citext") TO "service_role";


REVOKE ALL ON FUNCTION "public"."replace_agent_member_grants"("p_tenant" "uuid", "p_agent" "uuid", "p_grants" "jsonb") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."replace_agent_member_grants"("p_tenant" "uuid", "p_agent" "uuid", "p_grants" "jsonb") TO "service_role";


REVOKE ALL ON FUNCTION "public"."search_feed_messages"("p_tenant" "uuid", "p_user" "uuid", "p_channels" "uuid"[], "p_query" "text", "p_author_kind" "text", "p_author" "uuid", "p_before_rank" integer, "p_before" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."search_feed_messages"("p_tenant" "uuid", "p_user" "uuid", "p_channels" "uuid"[], "p_query" "text", "p_author_kind" "text", "p_author" "uuid", "p_before_rank" integer, "p_before" timestamp with time zone, "p_before_id" "uuid", "p_limit" integer) TO "service_role";


REVOKE ALL ON FUNCTION "public"."set_agent_chat_history_sharing"("p_tenant" "uuid", "p_agent" "uuid", "p_owner" "uuid", "p_on" boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."set_agent_chat_history_sharing"("p_tenant" "uuid", "p_agent" "uuid", "p_owner" "uuid", "p_on" boolean) TO "service_role";


GRANT ALL ON FUNCTION "public"."set_drive_object_ready_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_drive_object_ready_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_drive_object_ready_at"() TO "service_role";


GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."set_updated_at"() TO "service_role";


GRANT ALL ON FUNCTION "public"."split_part"("public"."citext", "public"."citext", integer) TO "postgres";
GRANT ALL ON FUNCTION "public"."split_part"("public"."citext", "public"."citext", integer) TO "anon";
GRANT ALL ON FUNCTION "public"."split_part"("public"."citext", "public"."citext", integer) TO "authenticated";
GRANT ALL ON FUNCTION "public"."split_part"("public"."citext", "public"."citext", integer) TO "service_role";


GRANT ALL ON FUNCTION "public"."strpos"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."strpos"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."strpos"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."strpos"("public"."citext", "public"."citext") TO "service_role";


REVOKE ALL ON FUNCTION "public"."tenant_drive_used_bytes"("p_tenant_id" "uuid") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."tenant_drive_used_bytes"("p_tenant_id" "uuid") TO "service_role";


GRANT ALL ON FUNCTION "public"."texticlike"("public"."citext", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."texticlike"("public"."citext", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."texticlike"("public"."citext", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."texticlike"("public"."citext", "text") TO "service_role";


GRANT ALL ON FUNCTION "public"."texticlike"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."texticlike"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."texticlike"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."texticlike"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."texticnlike"("public"."citext", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."texticnlike"("public"."citext", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."texticnlike"("public"."citext", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."texticnlike"("public"."citext", "text") TO "service_role";


GRANT ALL ON FUNCTION "public"."texticnlike"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."texticnlike"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."texticnlike"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."texticnlike"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."texticregexeq"("public"."citext", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."texticregexeq"("public"."citext", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."texticregexeq"("public"."citext", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."texticregexeq"("public"."citext", "text") TO "service_role";


GRANT ALL ON FUNCTION "public"."texticregexeq"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."texticregexeq"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."texticregexeq"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."texticregexeq"("public"."citext", "public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."texticregexne"("public"."citext", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."texticregexne"("public"."citext", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."texticregexne"("public"."citext", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."texticregexne"("public"."citext", "text") TO "service_role";


GRANT ALL ON FUNCTION "public"."texticregexne"("public"."citext", "public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."texticregexne"("public"."citext", "public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."texticregexne"("public"."citext", "public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."texticregexne"("public"."citext", "public"."citext") TO "service_role";


REVOKE ALL ON FUNCTION "public"."ticket_post_comment"("p_tenant" "uuid", "p_ticket" "uuid", "p_author" "uuid", "p_message_id" "uuid", "p_parent" "uuid", "p_body" "text", "p_agents" "jsonb", "p_locale" "text") FROM PUBLIC;
GRANT ALL ON FUNCTION "public"."ticket_post_comment"("p_tenant" "uuid", "p_ticket" "uuid", "p_author" "uuid", "p_message_id" "uuid", "p_parent" "uuid", "p_body" "text", "p_agents" "jsonb", "p_locale" "text") TO "service_role";


GRANT ALL ON FUNCTION "public"."touch_auto_approve_rules_updated_at"() TO "anon";
GRANT ALL ON FUNCTION "public"."touch_auto_approve_rules_updated_at"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."touch_auto_approve_rules_updated_at"() TO "service_role";


GRANT ALL ON FUNCTION "public"."translate"("public"."citext", "public"."citext", "text") TO "postgres";
GRANT ALL ON FUNCTION "public"."translate"("public"."citext", "public"."citext", "text") TO "anon";
GRANT ALL ON FUNCTION "public"."translate"("public"."citext", "public"."citext", "text") TO "authenticated";
GRANT ALL ON FUNCTION "public"."translate"("public"."citext", "public"."citext", "text") TO "service_role";


GRANT ALL ON FUNCTION "public"."validate_active_runtime_row"() TO "anon";
GRANT ALL ON FUNCTION "public"."validate_active_runtime_row"() TO "authenticated";
GRANT ALL ON FUNCTION "public"."validate_active_runtime_row"() TO "service_role";


GRANT ALL ON FUNCTION "public"."max"("public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."max"("public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."max"("public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."max"("public"."citext") TO "service_role";


GRANT ALL ON FUNCTION "public"."min"("public"."citext") TO "postgres";
GRANT ALL ON FUNCTION "public"."min"("public"."citext") TO "anon";
GRANT ALL ON FUNCTION "public"."min"("public"."citext") TO "authenticated";
GRANT ALL ON FUNCTION "public"."min"("public"."citext") TO "service_role";


GRANT ALL ON TABLE "public"."account_file_shares" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."agent_events" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."agent_events" TO "authenticated";
GRANT ALL ON TABLE "public"."agent_events" TO "service_role";


GRANT ALL ON SEQUENCE "public"."agent_events_cursor_seq" TO "anon";
GRANT ALL ON SEQUENCE "public"."agent_events_cursor_seq" TO "authenticated";
GRANT ALL ON SEQUENCE "public"."agent_events_cursor_seq" TO "service_role";


GRANT ALL ON TABLE "public"."agent_file_links" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."agent_mcp_servers" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."agent_mcp_servers" TO "authenticated";
GRANT ALL ON TABLE "public"."agent_mcp_servers" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."agent_members" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."agent_members" TO "authenticated";
GRANT ALL ON TABLE "public"."agent_members" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."agent_questions" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."agent_questions" TO "authenticated";
GRANT ALL ON TABLE "public"."agent_questions" TO "service_role";


GRANT ALL ON TABLE "public"."agent_turn_inputs" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."agents" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."agents" TO "authenticated";
GRANT ALL ON TABLE "public"."agents" TO "service_role";


GRANT ALL ON TABLE "public"."api_client_computers" TO "service_role";


GRANT ALL ON TABLE "public"."api_client_keys" TO "service_role";


GRANT ALL ON TABLE "public"."api_clients" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."background_agent_runs" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."background_agent_runs" TO "authenticated";
GRANT ALL ON TABLE "public"."background_agent_runs" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."background_run_log_archives" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."background_run_log_archives" TO "authenticated";
GRANT ALL ON TABLE "public"."background_run_log_archives" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."channel_connections" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."channel_connections" TO "authenticated";
GRANT ALL ON TABLE "public"."channel_connections" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."channel_pairing_codes" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."channel_pairing_codes" TO "authenticated";
GRANT ALL ON TABLE "public"."channel_pairing_codes" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."channel_user_links" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."channel_user_links" TO "authenticated";
GRANT ALL ON TABLE "public"."channel_user_links" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."chat_session_read_state" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."chat_session_read_state" TO "authenticated";
GRANT ALL ON TABLE "public"."chat_session_read_state" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."chat_session_shares" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."chat_session_shares" TO "authenticated";
GRANT ALL ON TABLE "public"."chat_session_shares" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."chat_sessions" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."chat_sessions" TO "authenticated";
GRANT ALL ON TABLE "public"."chat_sessions" TO "service_role";


GRANT ALL ON TABLE "public"."client_card_links" TO "service_role";


GRANT ALL ON TABLE "public"."client_conversations" TO "service_role";


GRANT ALL ON TABLE "public"."client_events" TO "service_role";


GRANT ALL ON TABLE "public"."client_turn_usage" TO "service_role";


GRANT ALL ON TABLE "public"."data_deletion_jobs" TO "service_role";


GRANT ALL ON TABLE "public"."discussion_event_seqs" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."discussion_events" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."discussion_events" TO "authenticated";
GRANT ALL ON TABLE "public"."discussion_events" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."drive_folder_shares" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."drive_folder_shares" TO "authenticated";
GRANT ALL ON TABLE "public"."drive_folder_shares" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."drive_objects" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."drive_objects" TO "authenticated";
GRANT ALL ON TABLE "public"."drive_objects" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."embed_chain_members" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."embed_chain_members" TO "authenticated";
GRANT ALL ON TABLE "public"."embed_chain_members" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."embed_tickets" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."embed_tickets" TO "authenticated";
GRANT ALL ON TABLE "public"."embed_tickets" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."embed_workspace_configs" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."embed_workspace_configs" TO "authenticated";
GRANT ALL ON TABLE "public"."embed_workspace_configs" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."feed_activity" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."feed_activity" TO "authenticated";
GRANT ALL ON TABLE "public"."feed_activity" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."feed_channel_members" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."feed_channel_members" TO "authenticated";
GRANT ALL ON TABLE "public"."feed_channel_members" TO "service_role";


GRANT ALL ON TABLE "public"."feed_channel_seqs" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."feed_channels" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."feed_channels" TO "authenticated";
GRANT ALL ON TABLE "public"."feed_channels" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."feed_events" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."feed_events" TO "authenticated";
GRANT ALL ON TABLE "public"."feed_events" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."feed_notification_preferences" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."feed_notification_preferences" TO "authenticated";
GRANT ALL ON TABLE "public"."feed_notification_preferences" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."feed_read_state" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."feed_read_state" TO "authenticated";
GRANT ALL ON TABLE "public"."feed_read_state" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."feed_thread_read_state" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."feed_thread_read_state" TO "authenticated";
GRANT ALL ON TABLE "public"."feed_thread_read_state" TO "service_role";


GRANT ALL ON TABLE "public"."file_share_reports" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."global_catalog_items" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."global_catalog_items" TO "authenticated";
GRANT ALL ON TABLE "public"."global_catalog_items" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."inbox_notifications" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."inbox_notifications" TO "authenticated";
GRANT ALL ON TABLE "public"."inbox_notifications" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."line_followers" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."line_followers" TO "authenticated";
GRANT ALL ON TABLE "public"."line_followers" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."line_pairing_codes" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."line_pairing_codes" TO "authenticated";
GRANT ALL ON TABLE "public"."line_pairing_codes" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."line_user_links" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."line_user_links" TO "authenticated";
GRANT ALL ON TABLE "public"."line_user_links" TO "service_role";


GRANT ALL ON TABLE "public"."mac_cloud_link" TO "service_role";


GRANT ALL ON TABLE "public"."mac_link_requests" TO "service_role";


GRANT ALL ON TABLE "public"."mac_links" TO "service_role";


GRANT ALL ON TABLE "public"."mac_remote_tunnels" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."member_onboardings" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."member_onboardings" TO "authenticated";
GRANT ALL ON TABLE "public"."member_onboardings" TO "service_role";


GRANT ALL ON TABLE "public"."member_presence" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."observability_archive_partitions" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."observability_archive_partitions" TO "authenticated";
GRANT ALL ON TABLE "public"."observability_archive_partitions" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."observability_daily_usage" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."observability_daily_usage" TO "authenticated";
GRANT ALL ON TABLE "public"."observability_daily_usage" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."org_chart_layouts" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."org_chart_layouts" TO "authenticated";
GRANT ALL ON TABLE "public"."org_chart_layouts" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."pending_approvals" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."pending_approvals" TO "authenticated";
GRANT ALL ON TABLE "public"."pending_approvals" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."project_members" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."project_members" TO "authenticated";
GRANT ALL ON TABLE "public"."project_members" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."project_page_publications" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."project_page_publications" TO "authenticated";
GRANT ALL ON TABLE "public"."project_page_publications" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."project_topics" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."project_topics" TO "authenticated";
GRANT ALL ON TABLE "public"."project_topics" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."runtime_email_sends" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."runtime_email_sends" TO "authenticated";
GRANT ALL ON TABLE "public"."runtime_email_sends" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."runtime_images" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."runtime_images" TO "authenticated";
GRANT ALL ON TABLE "public"."runtime_images" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."runtime_line_notifies" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."runtime_line_notifies" TO "authenticated";
GRANT ALL ON TABLE "public"."runtime_line_notifies" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."runtime_tool_installs" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."runtime_tool_installs" TO "authenticated";
GRANT ALL ON TABLE "public"."runtime_tool_installs" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."slack_config_tokens" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."slack_config_tokens" TO "authenticated";
GRANT ALL ON TABLE "public"."slack_config_tokens" TO "service_role";


GRANT ALL ON TABLE "public"."specialist_setup_projects" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."task_projects" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."task_projects" TO "authenticated";
GRANT ALL ON TABLE "public"."task_projects" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."task_ticket_assignees" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."task_ticket_assignees" TO "authenticated";
GRANT ALL ON TABLE "public"."task_ticket_assignees" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."task_tickets" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."task_tickets" TO "authenticated";
GRANT ALL ON TABLE "public"."task_tickets" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."tenant_catalog_installs" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."tenant_catalog_installs" TO "authenticated";
GRANT ALL ON TABLE "public"."tenant_catalog_installs" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."tenant_health" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."tenant_health" TO "authenticated";
GRANT ALL ON TABLE "public"."tenant_health" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."tenant_invitations" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."tenant_invitations" TO "authenticated";
GRANT ALL ON TABLE "public"."tenant_invitations" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."tenant_llm_oauth_creds" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."tenant_llm_oauth_creds" TO "authenticated";
GRANT ALL ON TABLE "public"."tenant_llm_oauth_creds" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."tenant_members" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."tenant_members" TO "authenticated";
GRANT ALL ON TABLE "public"."tenant_members" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."tenant_snapshots" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."tenant_snapshots" TO "authenticated";
GRANT ALL ON TABLE "public"."tenant_snapshots" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."tenants" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."tenants" TO "authenticated";
GRANT ALL ON TABLE "public"."tenants" TO "service_role";


GRANT ALL ON TABLE "public"."tiktok_post_forms" TO "service_role";


GRANT ALL ON TABLE "public"."tiktok_post_settings" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."usage_rollups" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."usage_rollups" TO "authenticated";
GRANT ALL ON TABLE "public"."usage_rollups" TO "service_role";


GRANT ALL ON TABLE "public"."workspace_file_publications" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."workspace_runtime_secrets" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."workspace_runtime_secrets" TO "authenticated";
GRANT ALL ON TABLE "public"."workspace_runtime_secrets" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."workspace_runtimes" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."workspace_runtimes" TO "authenticated";
GRANT ALL ON TABLE "public"."workspace_runtimes" TO "service_role";


GRANT SELECT,MAINTAIN ON TABLE "public"."workspace_skills" TO "anon";
GRANT SELECT,MAINTAIN ON TABLE "public"."workspace_skills" TO "authenticated";
GRANT ALL ON TABLE "public"."workspace_skills" TO "service_role";


ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON SEQUENCES TO "service_role";


ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON FUNCTIONS TO "service_role";


ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "postgres";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT SELECT,MAINTAIN ON TABLES TO "anon";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT SELECT,MAINTAIN ON TABLES TO "authenticated";
ALTER DEFAULT PRIVILEGES FOR ROLE "postgres" IN SCHEMA "public" GRANT ALL ON TABLES TO "service_role";


--
-- Dumped schema changes for auth and storage
--


--
-- Access the old migrations took away.
--
-- The database gives `anon` and `authenticated` every right on a new table and
-- function in `public`. The old migrations took most of that back, and a dump
-- does not record a right that is absent. Without these lines the browser's
-- roles could write to every table and call every function.
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  REVOKE INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON TABLES FROM anon, authenticated;

REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.agent_events FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.agent_mcp_servers FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.agent_members FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.agent_questions FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.agents FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.background_agent_runs FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.background_run_log_archives FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.channel_connections FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.channel_pairing_codes FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.channel_user_links FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.chat_session_read_state FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.chat_session_shares FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.chat_sessions FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.discussion_events FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.drive_folder_shares FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.drive_objects FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.embed_chain_members FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.embed_tickets FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.embed_workspace_configs FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.feed_activity FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.feed_channel_members FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.feed_channels FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.feed_events FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.feed_messages FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.feed_notification_preferences FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.feed_read_state FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.feed_thread_read_state FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.global_catalog_items FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.inbox_notifications FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.line_followers FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.line_pairing_codes FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.line_user_links FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.member_onboardings FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.observability_archive_partitions FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.observability_daily_usage FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.org_chart_layouts FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.pending_approvals FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.project_comments FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.project_members FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.project_page_publications FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.project_topics FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.runtime_email_sends FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.runtime_images FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.runtime_line_notifies FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.runtime_tool_installs FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.slack_config_tokens FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.task_comments FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.task_projects FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.task_ticket_assignees FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.task_tickets FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.tenant_catalog_installs FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.tenant_health FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.tenant_invitations FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.tenant_llm_oauth_creds FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.tenant_members FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.tenant_snapshots FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.tenants FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.usage_rollups FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.workspace_runtime_secrets FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.workspace_runtimes FROM anon, authenticated;
REVOKE INSERT, DELETE, UPDATE, TRUNCATE, REFERENCES, TRIGGER ON TABLE public.workspace_skills FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.agent_turn_cancel(p_turn uuid) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.agent_turn_chain(p_turn uuid, p_body text, p_agents jsonb) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.agent_turn_complete(p_turn uuid, p_outcome text, p_error text, p_failure_body text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.agent_turn_delivered(p_turn uuid, p_message_ids uuid[], p_lease_seconds integer) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.agent_turn_delivery_failed(p_turn uuid, p_error text, p_retry_seconds integer, p_max_attempts integer, p_failure_body text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.agent_turn_extend_lease(p_turn uuid, p_lease_seconds integer) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.agent_turn_heartbeat(p_turn uuid, p_lease_seconds integer) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.agent_turn_redeliver(p_turn uuid, p_max_redeliveries integer, p_error text, p_failure_body text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.agent_turn_retry(p_turn uuid, p_user uuid) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.agent_turn_split(p_turn uuid, p_message uuid, p_lease_seconds integer) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.agent_turns_claim(p_limit integer, p_claim_seconds integer, p_tenant_cap integer, p_tenant uuid) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.agent_turns_claim_expired(p_limit integer, p_claim_seconds integer) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.client_card_settle(p_link uuid, p_account text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.client_card_start(p_link uuid) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.client_computer_claim(p_client uuid, p_mode text, p_external_id text, p_name text, p_locale text, p_owner_email text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.client_computer_event(p_computer uuid, p_type text, p_payload jsonb) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.client_computer_tenant(p_computer uuid, p_slug text, p_name text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.client_event_settle(p_event uuid, p_delivered boolean, p_error text, p_retry_seconds integer) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.client_events_claim(p_limit integer, p_claim_seconds integer, p_conversation uuid) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.client_events_prune(p_before timestamp with time zone) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.client_post_message(p_computer uuid, p_conversation text, p_kind text, p_title text, p_message text, p_author text, p_author_name text, p_body text, p_sent_at timestamp with time zone, p_recent jsonb, p_attachments jsonb, p_agents jsonb, p_locale text, p_model text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.client_usage_summary(p_client uuid, p_mode text, p_from timestamp with time zone, p_to timestamp with time zone, p_group text, p_computer uuid, p_conversation text, p_agent text, p_author text, p_timezone text, p_limit integer) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.discussion_events_prune(p_before timestamp with time zone) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.feed_agent_message_put(p_turn uuid, p_message uuid, p_body text, p_card jsonb, p_final boolean, p_lease_seconds integer) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.feed_events_prune(p_before timestamp with time zone) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.feed_message_turns(p_message uuid, p_agents jsonb, p_requested_by uuid, p_locale text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.feed_navigation_state(p_tenant uuid, p_user uuid, p_channels uuid[]) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.feed_post_message(p_tenant uuid, p_channel uuid, p_author uuid, p_message_id uuid, p_parent uuid, p_body text, p_agents jsonb, p_locale text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.feed_thread_inbox(p_tenant uuid, p_user uuid, p_channels uuid[], p_before timestamp with time zone, p_before_id uuid) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.list_project_chats(p_tenant_id uuid, p_user_id uuid, p_project_id uuid, p_limit integer, p_offset integer, p_search text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.mark_feed_visible(p_tenant uuid, p_user uuid, p_channel uuid, p_message uuid, p_parent uuid) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.member_presence_snapshot(p_tenant uuid) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.member_presence_touch(p_tenant uuid, p_user uuid) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.project_post_comment(p_tenant uuid, p_project uuid, p_anchor_kind text, p_anchor_ref text, p_author uuid, p_message_id uuid, p_parent uuid, p_body text, p_agents jsonb, p_locale text) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.record_serverless_usage(p_tenant_id uuid, p_agent_id uuid, p_window_start timestamp with time zone, p_window_end timestamp with time zone, p_tokens_in bigint, p_tokens_out bigint) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.replace_agent_member_grants(p_tenant uuid, p_agent uuid, p_grants jsonb) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.search_feed_messages(p_tenant uuid, p_user uuid, p_channels uuid[], p_query text, p_author_kind text, p_author uuid, p_before_rank integer, p_before timestamp with time zone, p_before_id uuid, p_limit integer) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.set_agent_chat_history_sharing(p_tenant uuid, p_agent uuid, p_owner uuid, p_on boolean) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.tenant_drive_used_bytes(p_tenant_id uuid) FROM anon, authenticated;
REVOKE ALL ON FUNCTION public.ticket_post_comment(p_tenant uuid, p_ticket uuid, p_author uuid, p_message_id uuid, p_parent uuid, p_body text, p_agents jsonb, p_locale text) FROM anon, authenticated;
REVOKE ALL ON TABLE public.account_file_shares FROM anon, authenticated;
REVOKE ALL ON TABLE public.agent_file_links FROM anon, authenticated;
REVOKE ALL ON TABLE public.agent_turn_inputs FROM anon, authenticated;
REVOKE ALL ON TABLE public.agent_turns FROM anon, authenticated;
REVOKE ALL ON TABLE public.api_client_computers FROM anon, authenticated;
REVOKE ALL ON TABLE public.api_client_keys FROM anon, authenticated;
REVOKE ALL ON TABLE public.api_clients FROM anon, authenticated;
REVOKE ALL ON TABLE public.client_card_links FROM anon, authenticated;
REVOKE ALL ON TABLE public.client_conversations FROM anon, authenticated;
REVOKE ALL ON TABLE public.client_events FROM anon, authenticated;
REVOKE ALL ON TABLE public.client_messages FROM anon, authenticated;
REVOKE ALL ON TABLE public.client_turn_usage FROM anon, authenticated;
REVOKE ALL ON TABLE public.data_deletion_jobs FROM anon, authenticated;
REVOKE ALL ON TABLE public.discussion_event_seqs FROM anon, authenticated;
REVOKE ALL ON TABLE public.feed_channel_seqs FROM anon, authenticated;
REVOKE ALL ON TABLE public.file_share_reports FROM anon, authenticated;
REVOKE ALL ON TABLE public.mac_cloud_link FROM anon, authenticated;
REVOKE ALL ON TABLE public.mac_link_requests FROM anon, authenticated;
REVOKE ALL ON TABLE public.mac_links FROM anon, authenticated;
REVOKE ALL ON TABLE public.mac_remote_tunnels FROM anon, authenticated;
REVOKE ALL ON TABLE public.member_presence FROM anon, authenticated;
REVOKE ALL ON TABLE public.specialist_setup_projects FROM anon, authenticated;
REVOKE ALL ON TABLE public.tiktok_post_forms FROM anon, authenticated;
REVOKE ALL ON TABLE public.tiktok_post_settings FROM anon, authenticated;
REVOKE ALL ON TABLE public.workspace_file_publications FROM anon, authenticated;


--
-- Realtime: who may listen to which broadcast topic.
--
-- Only where Realtime's schema exists (hosted, or a self-host with Realtime on).
--

DO $$
BEGIN
  IF to_regclass('realtime.messages') IS NOT NULL AND to_regprocedure('realtime.topic()') IS NOT NULL THEN
    EXECUTE $policy$
      CREATE POLICY feed_group_broadcast_select ON realtime.messages
        FOR SELECT TO authenticated
        USING (
          realtime.messages.extension = 'broadcast'
          AND private.can_read_feed_group_topic((SELECT realtime.topic()))
        )
    $policy$;
    EXECUTE $policy$
      CREATE POLICY discussion_broadcast_select ON realtime.messages
        FOR SELECT TO authenticated
        USING (
          realtime.messages.extension = 'broadcast'
          AND private.can_read_discussion_topic((SELECT realtime.topic()))
        )
    $policy$;
    EXECUTE $policy$
      CREATE POLICY chat_thread_broadcast_select ON realtime.messages
        FOR SELECT TO authenticated
        USING (
          realtime.messages.extension = 'broadcast'
          AND private.can_read_chat_topic((SELECT realtime.topic()))
        )
    $policy$;
  END IF;
END;
$$;


--
-- The tool catalog. The only rows a new database starts with.
--

INSERT INTO public.global_catalog_items (slug, kind, version, title, description, trust_tier, manifest, r2_bucket, r2_key, package_url, sha256, runtime_min_version, disabled)
  VALUES ('brave-web-search', 'runtime_tool', '0.1.0', 'Brave web search', 'Search the web with the Brave Search API. Read page bodies with Gemini URL context (preferred) or sandbox curl when raw HTML is required.', 'official', '{"docs": "https://api-dashboard.search.brave.com/app/documentation/web-search/get-started", "provider": "brave", "capabilities": ["webSearch"], "egressDomains": ["api.search.brave.com"], "runtimeToolId": "brave_web_search", "companionTools": ["gemini_url_context"], "requiredSecrets": ["BRAVE_SEARCH_API_KEY"]}', NULL, NULL, NULL, NULL, '0.2.5', false);
INSERT INTO public.global_catalog_items (slug, kind, version, title, description, trust_tier, manifest, r2_bucket, r2_key, package_url, sha256, runtime_min_version, disabled)
  VALUES ('exa-web-search', 'runtime_tool', '0.1.0', 'Exa web search', 'Search the web with the Exa Search API. Returns results with a text excerpt and relevance highlights inline; read full pages with gemini_url_context.', 'official', '{"docs": "https://docs.exa.ai/reference/search", "provider": "exa", "capabilities": ["webSearch"], "egressDomains": ["api.exa.ai"], "runtimeToolId": "exa_web_search", "requiredSecrets": ["EXA_API_KEY"]}', NULL, NULL, NULL, NULL, '0.5.0', false);
INSERT INTO public.global_catalog_items (slug, kind, version, title, description, trust_tier, manifest, r2_bucket, r2_key, package_url, sha256, runtime_min_version, disabled)
  VALUES ('gemini-ocr', 'runtime_tool', '0.1.0', 'Gemini OCR', 'Extract text from images and PDFs with Gemini 3.1 Flash-Lite.', 'official', '{"docs": "https://ai.google.dev/gemini-api/docs/models/gemini-3.1-flash-lite?hl=ja", "model": "gemini-3.1-flash-lite", "limits": {"geminiFileApiBytes": 2147483648, "inlinePayloadBytes": 104857600, "pdfInlinePayloadBytes": 52428800}, "provider": "google", "runtimeToolId": "gemini_ocr", "optionalSecrets": ["GOOGLE_GENERATIVE_AI_API_KEY"], "requiredSecrets": ["GEMINI_API_KEY"], "supportedInputs": ["image/png", "image/jpeg", "image/webp", "application/pdf"]}', NULL, NULL, NULL, NULL, '0.2.0', true);
INSERT INTO public.global_catalog_items (slug, kind, version, title, description, trust_tier, manifest, r2_bucket, r2_key, package_url, sha256, runtime_min_version, disabled)
  VALUES ('gemini-url-context', 'runtime_tool', '0.1.0', 'Gemini URL context', 'Read and extract information from public URLs with Gemini URL context. Use after Brave web search; no per-host sandbox egress.', 'official', '{"docs": "https://ai.google.dev/gemini-api/docs/url-context", "model": "gemini-3.1-flash-lite", "provider": "google", "capabilities": ["urlContext"], "egressDomains": ["generativelanguage.googleapis.com"], "runtimeToolId": "gemini_url_context", "optionalSecrets": ["GOOGLE_GENERATIVE_AI_API_KEY"], "requiredSecrets": ["GEMINI_API_KEY"]}', NULL, NULL, NULL, NULL, '0.2.5', false);
INSERT INTO public.global_catalog_items (slug, kind, version, title, description, trust_tier, manifest, r2_bucket, r2_key, package_url, sha256, runtime_min_version, disabled)
  VALUES ('gemini-web-research', 'runtime_tool', '0.1.0', 'Gemini web research', 'Search the web and inspect URLs with Gemini 3.1 Flash-Lite.', 'official', '{"docs": "https://ai.google.dev/gemini-api/docs/google-search", "model": "gemini-3.1-flash-lite", "provider": "google", "capabilities": ["googleSearch", "urlContext"], "egressDomains": ["generativelanguage.googleapis.com", "*.googleapis.com", "google.com", "*.google.com"], "runtimeToolId": "gemini_web_research", "optionalSecrets": ["GOOGLE_GENERATIVE_AI_API_KEY"], "requiredSecrets": ["GEMINI_API_KEY"]}', NULL, NULL, NULL, NULL, '0.2.5', true);
INSERT INTO public.global_catalog_items (slug, kind, version, title, description, trust_tier, manifest, r2_bucket, r2_key, package_url, sha256, runtime_min_version, disabled)
  VALUES ('resend-send-email', 'runtime_tool', '0.1.0', 'Send email', 'Send emails through this workspace''s email service. One-shot: no edit/recall, replies are not received by the agent.', 'official', '{"docs": "https://resend.com/docs/api-reference/emails/send-email", "provider": "resend", "capabilities": ["sendEmail"], "runtimeToolId": "send_email", "platformService": "email"}', NULL, NULL, NULL, NULL, '0.5.0', false);


--
-- The dump's settings at the top of this file (an empty search path among
-- them) would otherwise stay on for the migration that runs next in the same
-- session.
--

RESET ALL;
