-- EU AI Act, Article 50(2): AI-written text must be recognisable as such. Plain text cannot carry metadata and the
-- model providers' watermarks are not ours to control, so a fingerprint of each generated passage is logged and can be
-- checked later. Only the hash is kept: no text, no person, no organization. See docs/eu-ai-act.md.
create table public.ai_output_log (
  hash text primary key check (char_length(hash) = 64),
  action text not null,
  created_at timestamptz not null default now()
);
alter table public.ai_output_log enable row level security;
revoke all on public.ai_output_log from public, anon, authenticated;
grant select, insert on public.ai_output_log to service_role;
