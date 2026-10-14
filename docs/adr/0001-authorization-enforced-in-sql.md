# Authorization is enforced in SQL from a stored permission matrix

Every permission check runs in Postgres through `has_permission(org, user, permission)`, which reads the organization's `role_permissions` table. RLS policies and RPCs call it; no role arrays are hard-coded in policies. We chose this over per-policy role lists because the editable permission matrix would otherwise be cosmetic, and over client-side checks because the client is not a trust boundary. The client's `can()` only hides controls.
