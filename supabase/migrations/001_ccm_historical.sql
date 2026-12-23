-- Foundation only. Apply to a new staging Supabase project after review.
begin;
create table if not exists public.ccm_creators (
 id uuid primary key default gen_random_uuid(), display_name text not null, fin_creator_id text unique,
 archived_at timestamptz, created_at timestamptz not null default now()
);
create table if not exists public.ccm_creator_memberships (
 creator_id uuid references public.ccm_creators(id) on delete cascade,
 user_id uuid references auth.users(id) on delete cascade,
 role text not null check(role in ('ccm','department','management','admin')),
 primary key(creator_id,user_id)
);
create table if not exists public.ccm_social_accounts (
 id text primary key, creator_id uuid references public.ccm_creators(id), platform text not null,
 handle text not null, external_id text, source_profile_name text, archived_at timestamptz,
 unique(platform,external_id)
);
create table if not exists public.ccm_import_reports (
 id text primary key, filename text not null, source text not null, report_date date not null,
 scope text not null check(scope in ('daily','monthly','creator','platform')),
 first_post timestamp, last_post timestamp, reconciled boolean, imported_at timestamptz not null default now()
);
create table if not exists public.ccm_social_posts (
 id text primary key, account_id text references public.ccm_social_accounts(id),
 published_source_timestamp timestamp, content_type text, post_url text
);
create table if not exists public.ccm_account_observations (
 report_id text references public.ccm_import_reports(id), account_id text references public.ccm_social_accounts(id),
 followers bigint check(followers>=0), posts bigint check(posts>=0), reported_views bigint check(reported_views>=0),
 engagements bigint check(engagements>=0), primary key(report_id,account_id)
);
create table if not exists public.ccm_post_observations (
 report_id text references public.ccm_import_reports(id), post_id text references public.ccm_social_posts(id),
 reported_views bigint check(reported_views>=0), engagements bigint check(engagements>=0),
 reactions bigint check(reactions>=0), comments bigint check(comments>=0), shares bigint check(shares>=0),
 primary key(report_id,post_id)
);
create table if not exists public.ccm_tracking_links (
 id uuid primary key default gen_random_uuid(), creator_id uuid not null references public.ccm_creators(id),
 account_id text references public.ccm_social_accounts(id), url text not null, external_id text,
 archived_at timestamptz, unique(creator_id,url)
);
create table if not exists public.ccm_tracking_observations (
 link_id uuid references public.ccm_tracking_links(id), observed_on date, source text not null,
 clicks bigint check(clicks>=0), conversions bigint check(conversions>=0), attributed_revenue numeric(18,2),
 currency text, primary key(link_id,observed_on,source)
);
create table if not exists public.ccm_revenue_observations (
 creator_id uuid references public.ccm_creators(id), observed_on date, source text,
 currency text not null, sales numeric(18,2), ppv numeric(18,2), subscriptions bigint,
 primary key(creator_id,observed_on,source,currency)
);
create table if not exists public.ccm_trial_reels (
 external_id text primary key, account_id text references public.ccm_social_accounts(id),
 post_id text references public.ccm_social_posts(id), published_at timestamptz, status text, refreshed_at timestamptz
);
create table if not exists public.ccm_content_quotas (
 id uuid primary key default gen_random_uuid(), account_id text not null references public.ccm_social_accounts(id), 
 week_start date not null, content_type text not null, target integer not null check(target>=0), unique(account_id,week_start,content_type)
);
create table if not exists public.ccm_weekly_scores (
 creator_id uuid references public.ccm_creators(id), week_start date, ccm_user_id uuid references auth.users(id),
 score numeric(3,1) check(score between 0 and 10), notes text, primary key(creator_id,week_start,ccm_user_id)
);
create table if not exists public.ccm_integration_runs (
 id uuid primary key default gen_random_uuid(), source text not null, started_at timestamptz not null default now(),
 finished_at timestamptz, status text not null, records_inserted integer, safe_error text
);
create table if not exists public.ccm_audit_events (
 id bigint generated always as identity primary key, actor_id uuid references auth.users(id), 
 event_type text not null, entity_type text not null, entity_id text, occurred_at timestamptz not null default now(), detail jsonb
);
create index if not exists ccm_reports_date on public.ccm_import_reports(report_date);
create index if not exists ccm_posts_account_date on public.ccm_social_posts(account_id,published_source_timestamp);
create index if not exists ccm_observations_post on public.ccm_post_observations(post_id);
create index if not exists ccm_account_obs_account on public.ccm_account_observations(account_id);
-- Default deny all client access until real membership and production permission review.
-- Server import uses a service role stored ONLY in trusted backend secrets. No browser service keys.
do $$ declare t text; begin
 foreach t in array array['ccm_creators','ccm_creator_memberships','ccm_social_accounts','ccm_import_reports','ccm_social_posts','ccm_account_observations','ccm_post_observations','ccm_tracking_links','ccm_tracking_observations','ccm_revenue_observations','ccm_trial_reels','ccm_content_quotas','ccm_weekly_scores','ccm_integration_runs','ccm_audit_events'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from anon, authenticated',t);
 end loop;
end $$;
commit;
