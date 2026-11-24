-- Two functions the server needs as `service_role` were closed to it, and both failures were invisible:
--   * glossary_terms_for calls project_org, so every server-side AI call (autopilot, bulk translation, review, the MCP
--     glossary tool) got "permission denied", which callers read as "no glossary terms". Glossaries never reached the
--     model.
--   * write_audit, used to record MCP tool calls in the audit log, had no grant for the service role, so those calls
--     were never recorded.
-- Both are security definer and only read or append within the organization they are given.
grant execute on function public.project_org(uuid) to service_role;
grant execute on function public.write_audit(uuid, text, text, text, jsonb, boolean) to service_role;
