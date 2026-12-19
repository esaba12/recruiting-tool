create table public.recruiting_alerts (
  user_id uuid not null references auth.users(id) on delete cascade,
  alert_key text not null,
  primary key (user_id, alert_key)
);

alter table public.recruiting_alerts enable row level security;
revoke all on public.recruiting_alerts from anon, authenticated;
grant select, insert on public.recruiting_alerts to service_role;
