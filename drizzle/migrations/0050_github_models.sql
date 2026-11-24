-- Bring your own AI account, for everyone.
--  * GitHub Models joins Anthropic and OpenAI as a provider an organization can connect. It is GitHub's own inference
--    service: a GitHub token with the `models` permission, billed to that GitHub account.
--  * Organization provider keys no longer need the Enterprise plan. The organization's own account pays for the AI, so
--    there is nothing to meter, and "bring your own key" is part of every plan.
alter table public.provider_configs drop constraint if exists provider_configs_provider_check;
alter table public.provider_configs add constraint provider_configs_provider_check
  check (provider in ('anthropic', 'openai', 'github', 'deepl', 'google'));

create or replace function public.guard_provider_config()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;
