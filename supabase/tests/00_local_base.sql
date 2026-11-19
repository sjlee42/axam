-- 로컬 Postgres 16에서 마이그레이션을 돌리기 위한 바탕 (Supabase가 원래 갖고 있는 것만 흉내 낸다)
-- 실행 방법은 db_rules.sql 머리에 있다. 원격 DB에는 절대 돌리지 않는다.

create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;

grant usage on schema public to anon, authenticated, service_role;

create schema auth;
grant usage on schema auth to anon, authenticated, service_role;

create table auth.users (id uuid primary key, email text unique);

-- Supabase의 auth.uid()와 같은 자리: 요청의 로그인 사용자 id
create function auth.uid() returns uuid
language sql stable
as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;

create schema storage;
create table storage.buckets (
  id text primary key,
  name text not null,
  public boolean default false
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text
);
