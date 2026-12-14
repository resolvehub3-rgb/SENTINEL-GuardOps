-- Sentinel GuardOps - Supabase schema
-- Run this entire script in the Supabase SQL editor.

-- ---------------------------------------------------------------------------
-- Core / auth
-- ---------------------------------------------------------------------------
create table if not exists public.users (
  id text primary key,
  name text not null,
  email text not null unique,
  password_hash text not null,
  role text not null check (role in ('company','supervisor','guard','admin')),
  company_id text,
  company_name text,
  employee_id text,
  avatar text,
  initials text,
  title text,
  assigned_post_id text,
  assigned_post_name text,
  supervisor_id text,
  supervisor_name text,
  created_at timestamptz default now()
);

-- ---------------------------------------------------------------------------
-- Companies & clients
-- ---------------------------------------------------------------------------
create table if not exists public.companies (
  id text primary key,
  name text not null,
  contact_person text,
  contact_email text,
  registered_at text,
  guards_count integer default 0,
  locations_count integer default 0,
  approval_status text,
  subscription_status text,
  plan_name text,
  monthly_fee numeric default 0,
  sms_credits_used integer default 0,
  sms_credits_limit integer default 0
);

create table if not exists public.clients (
  id text primary key,
  company_id text references public.companies(id) on delete cascade,
  name text not null,
  industry text,
  contact_name text,
  contact_email text,
  contact_phone text,
  active_sites integer default 0,
  contract_value_monthly numeric default 0,
  status text,
  billing_cycle text,
  service_notes text,
  contract_start_date text,
  created_by_company_owner boolean default false
);

-- ---------------------------------------------------------------------------
-- Locations, supervisors, guards
-- ---------------------------------------------------------------------------
create table if not exists public.locations (
  id text primary key,
  company_id text references public.companies(id) on delete cascade,
  client_id text references public.clients(id) on delete set null,
  client_name text,
  name text not null,
  post_code text,
  address text,
  zone text,
  supervisor_id text,
  supervisor_name text,
  assigned_guards_count integer default 0,
  on_duty_count integer default 0,
  attendance_rate numeric default 0,
  share_percent numeric default 0,
  status text,
  map_x numeric default 0,
  map_y numeric default 0,
  monthly_fee numeric,
  required_guards integer,
  shift_coverage text,
  service_notes text
);

create table if not exists public.supervisors (
  id text primary key,
  company_id text references public.companies(id) on delete cascade,
  name text not null,
  employee_id text,
  email text,
  phone text,
  avatar text,
  assigned_locations text[] default '{}',
  assigned_guards_count integer default 0,
  avg_response_minutes numeric default 0,
  status text
);

create table if not exists public.guards (
  id text primary key,
  company_id text references public.companies(id) on delete cascade,
  name text not null,
  employee_id text,
  avatar text,
  phone text,
  status text,
  tracking_state text,
  location_id text references public.locations(id) on delete set null,
  location_name text,
  post_name text,
  supervisor_id text references public.supervisors(id) on delete set null,
  supervisor_name text,
  shift_type text,
  shift_window text,
  shift_start_time text,
  last_activity text,
  last_gps_update text,
  gps_accuracy_meters numeric,
  map_x numeric default 0,
  map_y numeric default 0,
  attendance_score numeric default 0
);

-- ---------------------------------------------------------------------------
-- Scheduling & attendance
-- ---------------------------------------------------------------------------
create table if not exists public.duty_schedules (
  id text primary key,
  company_id text references public.companies(id) on delete cascade,
  location_id text references public.locations(id) on delete cascade,
  location_name text,
  supervisor_id text references public.supervisors(id) on delete set null,
  shift_type text,
  start_time text,
  end_time text,
  date text,
  assigned_guard_ids text[] default '{}',
  assigned_guard_names text[] default '{}',
  required_guards integer default 0,
  status text
);

create table if not exists public.attendance (
  id text primary key,
  company_id text references public.companies(id) on delete cascade,
  guard_id text references public.guards(id) on delete cascade,
  guard_name text,
  employee_id text,
  location_name text,
  shift_date text,
  scheduled_start text,
  actual_check_in text,
  check_out text,
  status text
);

-- ---------------------------------------------------------------------------
-- Occurrences & incidents
-- ---------------------------------------------------------------------------
create table if not exists public.occurrences (
  id text primary key,
  company_id text references public.companies(id) on delete cascade,
  guard_id text references public.guards(id) on delete cascade,
  guard_name text,
  location_id text references public.locations(id) on delete set null,
  location_name text,
  supervisor_id text,
  shift_type text,
  category text,
  description text,
  evidence_url text,
  evidence_type text,
  gps_label text,
  created_at text,
  status text
);

create table if not exists public.incidents (
  id text primary key,
  company_id text references public.companies(id) on delete cascade,
  guard_id text references public.guards(id) on delete cascade,
  guard_name text,
  location_id text references public.locations(id) on delete set null,
  location_name text,
  supervisor_id text,
  type text,
  severity text,
  description text,
  evidence_url text,
  reported_at text,
  status text
);

create table if not exists public.shift_reports (
  id text primary key,
  company_id text references public.companies(id) on delete cascade,
  guard_id text references public.guards(id) on delete cascade,
  guard_name text,
  guard_avatar text,
  employee_id text,
  location_id text references public.locations(id) on delete set null,
  location_name text,
  supervisor_id text,
  supervisor_name text,
  shift_type text,
  shift_date text,
  shift_start text,
  shift_end text,
  submitted_at text,
  attendance_status text,
  occurrences_count integer default 0,
  incidents_count integer default 0,
  handover_notes text,
  final_summary text,
  evidence_urls text[] default '{}',
  status text,
  review_reason text,
  reviewed_at text,
  verified_at text
);

-- ---------------------------------------------------------------------------
-- Activity, announcements, notifications
-- ---------------------------------------------------------------------------
create table if not exists public.activities (
  id text primary key,
  company_id text references public.companies(id) on delete cascade,
  scope text,
  type text,
  message text,
  time_ago text,
  created_at text,
  status_label text,
  tone text
);

create table if not exists public.announcements (
  id text primary key,
  company_id text references public.companies(id) on delete cascade,
  title text,
  body text,
  audience text,
  author text,
  created_at text,
  priority text
);

create table if not exists public.notifications (
  id text primary key,
  role_target text,
  title text,
  message text,
  time_ago text,
  read boolean default false,
  tone text
);

-- ---------------------------------------------------------------------------
-- Platform / billing / support
-- ---------------------------------------------------------------------------
create table if not exists public.platform_users (
  id text primary key,
  name text,
  email text,
  role text,
  company_name text,
  status text,
  last_login text
);

create table if not exists public.invoices (
  id text primary key,
  company_id text references public.companies(id) on delete cascade,
  company_name text,
  plan_name text,
  amount numeric default 0,
  period text,
  status text,
  issued_at text
);

create table if not exists public.support_tickets (
  id text primary key,
  company_name text,
  subject text,
  priority text,
  status text,
  updated_at text
);

create table if not exists public.audit_logs (
  id text primary key,
  actor text,
  role text,
  action text,
  target text,
  timestamp text,
  ip_address text
);

create table if not exists public.system_health (
  id text primary key,
  name text,
  status text,
  uptime_percent numeric default 0,
  latency_ms numeric default 0,
  note text
);

create table if not exists public.guard_shift_history (
  id text primary key,
  guard_id text references public.guards(id) on delete cascade,
  date text,
  post_name text,
  shift_window text,
  check_in text,
  check_out text,
  occurrences_logged integer default 0,
  incidents_reported integer default 0,
  report_status text
);

-- ---------------------------------------------------------------------------
-- Maintenance
-- ---------------------------------------------------------------------------
create table if not exists public.maintenance (
  id text primary key default 'main',
  enabled boolean default false,
  title text,
  message text,
  severity text,
  estimated_duration text,
  scheduled_window text,
  company_dashboard boolean default true,
  supervisor_dashboard boolean default true,
  guard_dashboard boolean default true,
  allow_read_only_access boolean default false,
  notify_users_banner boolean default true,
  contact_note text,
  updated_at text,
  updated_by text
);

create table if not exists public.maintenance_history (
  id text primary key,
  action text,
  title text,
  severity text,
  duration text,
  actor text,
  timestamp text
);

-- ---------------------------------------------------------------------------
-- Application state document (used by the current server runtime)
-- ---------------------------------------------------------------------------
create table if not exists public.guardops_state (
  id text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now(),
  version bigint not null default 0
);

-- ---------------------------------------------------------------------------
-- Disable RLS for the current server-side anon-key access model.
-- (For production hardening, enable RLS and use the service-role key server-side.)
do $$
declare r record;
begin
  for r in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I disable row level security', r.tablename);
  end loop;
end $$;

-- Seed data
-- ---------------------------------------------------------------------------
insert into public.users (id, name, email, password_hash, role, company_name, initials, title)
values (
  'usr-admin-1',
  'Platform Super Admin',
  'samteck@gmail.com',
  '3d80382928d347c4f1f0615e166aa59853c7f8bdf3fe1adba916b9f601746a9f',
  'admin',
  'Samley Technologies',
  'SA',
  'Platform Super Admin'
)
on conflict (id) do nothing;

insert into public.maintenance (id, enabled, title, message, severity, estimated_duration, scheduled_window, updated_at, updated_by)
values (
  'main',
  false,
  'System Under Scheduled Maintenance',
  'Sentinel GuardOps is undergoing scheduled maintenance to optimize operational services and database performance. Normal dashboard access will resume shortly.',
  'Planned',
  '30 minutes',
  'Immediate',
  'Never',
  'System Default'
)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- SMS integration
-- ---------------------------------------------------------------------------
create table if not exists public.sms_budgets (
  id text primary key,
  company_id text references public.companies(id) on delete cascade,
  period text not null,
  monthly_allocation numeric default 50,
  currency text default 'GHS',
  used_amount numeric default 0,
  created_at timestamptz default now(),
  updated_at timestamptz default now(),
  unique (company_id, period)
);

create table if not exists public.sms_templates (
  id text primary key,
  template_key text not null unique,
  body text not null,
  variables text[] default '{}',
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table if not exists public.sms_transactions (
  id text primary key,
  company_id text references public.companies(id) on delete cascade,
  recipient_phone text not null,
  recipient_role text,
  category text,
  template_id text references public.sms_templates(id) on delete set null,
  message text,
  segments integer default 1,
  provider_transaction_id text,
  provider_response jsonb,
  cost numeric,
  status text not null default 'queued',
  delivery_status text,
  failure_reason text,
  created_at timestamptz default now(),
  submitted_at timestamptz,
  delivered_at timestamptz
);

create table if not exists public.sms_invitations (
  id text primary key,
  company_id text references public.companies(id) on delete cascade,
  role text not null check (role in ('guard','supervisor')),
  recipient_name text not null,
  recipient_phone text not null,
  token_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_by text references public.users(id) on delete set null,
  created_at timestamptz default now()
);

insert into public.guardops_state (id, data, updated_at)
values (
  'main',
  '{"users":[{"id":"usr-admin-1","name":"Platform Super Admin","email":"samteck@gmail.com","passwordHash":"3d80382928d347c4f1f0615e166aa59853c7f8bdf3fe1adba916b9f601746a9f","role":"admin","companyName":"Samley Technologies","initials":"SA","title":"Platform Super Admin"}],"clients":[],"locations":[],"supervisors":[],"guards":[],"schedules":[],"attendance":[],"occurrences":[],"incidents":[],"shiftReports":[],"activities":[],"announcements":[],"notifications":[],"companies":[],"platformUsers":[],"invoices":[],"supportTickets":[],"auditLogs":[],"systemHealth":[],"guardShiftHistory":[],"incidentSeries":{"today":[],"7d":[],"30d":[]},"billingMonthlySeries":[],"guardActiveShiftIso":{},"companyFleetOnDutyOffset":0,"supervisorFleetOffset":0,"maintenance":{"enabled":false,"title":"System Under Scheduled Maintenance","message":"Sentinel GuardOps is undergoing scheduled maintenance to optimize operational services and database performance. Normal dashboard access will resume shortly.","severity":"Planned","estimatedDuration":"30 minutes","scheduledWindow":"Immediate","affectedScopes":{"companyDashboard":true,"supervisorDashboard":true,"guardDashboard":true},"allowReadOnlyAccess":false,"notifyUsersBanner":true,"contactNote":"For urgent field escalations during maintenance, contact your regional dispatch lead.","updatedAt":"Never","updatedBy":"System Default"},"maintenanceHistory":[]}'::jsonb,
  now()
)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------
-- Server-side session store (Vercel/serverless deployment).
-- Written only by the API via the service-role key. RLS enabled with no
-- policies so the browser (anon key) can never touch session tokens.
-- ---------------------------------------------------------------------------
create table if not exists public.guardops_sessions (
  token text primary key,
  user_id text not null,
  role text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

create index if not exists guardops_sessions_user_id_idx
  on public.guardops_sessions (user_id);

create index if not exists guardops_sessions_expires_at_idx
  on public.guardops_sessions (expires_at);

alter table public.guardops_sessions enable row level security;
