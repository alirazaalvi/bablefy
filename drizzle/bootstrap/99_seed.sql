-- The single account the app runs as while authentication is disabled (override with APP_USER_ID / APP_USER_EMAIL).
insert into auth.users (id, email) values ('00000000-0000-4000-8000-000000000001', 'admin@lokalize.local')
on conflict (id) do nothing;
