-- DeepSeek, GLM (Z.ai), Qwen, Kimi (Moonshot), Mistral, Google Gemini and OpenRouter join the providers an organization
-- can connect. The list mirrors ALL_PROVIDER_IDS in src/lib/ai/providers-catalog.ts. Language routing also gains
-- GitHub Models, which it was missing.
alter table public.provider_configs drop constraint if exists provider_configs_provider_check;
alter table public.provider_configs add constraint provider_configs_provider_check check (provider in
  ('anthropic', 'openai', 'github', 'deepseek', 'zai', 'qwen', 'moonshot', 'mistral', 'gemini', 'openrouter', 'deepl', 'google'));
alter table public.provider_routes drop constraint if exists provider_routes_provider_check;
alter table public.provider_routes add constraint provider_routes_provider_check check (provider in
  ('anthropic', 'openai', 'github', 'deepseek', 'zai', 'qwen', 'moonshot', 'mistral', 'gemini', 'openrouter', 'deepl', 'google'));
