-- Hardens ai_batch_note: only AI-sourced changes are recorded in a batch (see the comment in the function).
create or replace function public.ai_batch_note(_batch uuid, _translation uuid, _kind text)
returns boolean language plpgsql security definer set search_path = public as $$
declare _b public.ai_batches; _h public.translation_history;
begin
  if not public.is_service_call() then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into _b from public.ai_batches where id = _batch;
  if not found then raise exception 'Batch not found'; end if;
  select * into _h from public.translation_history where translation_id = _translation and org_id = _b.org_id order by seq desc limit 1;
  if not found then return false; end if;
  -- Only changes the AI made belong in a batch. A person's edit that landed in the gap between the AI write and this call
  -- must stay out, or undo would revert it.
  if _h.source not in ('ai', 'workflow', 'ai-review') then return false; end if;
  if (_h.prev_value, _h.prev_status) is not distinct from (_h.new_value, _h.new_status) then return false; end if;
  insert into public.ai_batch_items(batch_id, translation_id, kind, prev_value, prev_status, new_value, new_status)
  values (_batch, _translation, _kind, _h.prev_value, _h.prev_status, _h.new_value, _h.new_status);
  return true;
end $$;

revoke execute on function public.ai_batch_note(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.ai_batch_note(uuid, uuid, text) to service_role;
