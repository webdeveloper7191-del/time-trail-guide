create type public.app_role as enum ('payroll_admin');

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  role public.app_role not null,
  created_at timestamptz not null default now(),
  unique (user_id, role)
);
grant select on public.user_roles to authenticated;
grant all on public.user_roles to service_role;
alter table public.user_roles enable row level security;
create policy "Users read their own roles" on public.user_roles
  for select to authenticated using (user_id = (select auth.uid()));

create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.user_roles where user_id = _user_id and role = _role)
$$;
revoke execute on function public.has_role(uuid, public.app_role) from public, anon;
grant execute on function public.has_role(uuid, public.app_role) to authenticated, service_role;

create table public.payroll_journal_postings (
  run_id text primary key,
  platform text not null default 'xero',
  status text not null default 'pending',
  tenant_id text,
  tenant_name text,
  external_id text,
  fingerprint text not null,
  journal_date date not null,
  total numeric(14,2) not null default 0,
  posted_by uuid not null,
  posted_by_email text,
  posted_at timestamptz not null default now()
);
grant select on public.payroll_journal_postings to authenticated;
grant all on public.payroll_journal_postings to service_role;
alter table public.payroll_journal_postings enable row level security;
create policy "Payroll admins read journal postings" on public.payroll_journal_postings
  for select to authenticated
  using ((select public.has_role((select auth.uid()), 'payroll_admin')));