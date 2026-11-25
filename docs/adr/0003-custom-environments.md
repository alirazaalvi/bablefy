# Organizations define their own environments

Environments were a database enum of three values. They are now rows each organization manages, in an `environments` table: an identifier (used by the API, CLI and `keys.environment`), a display name, a position in the release order and one default.

- Content tables keep a text `environment` column with a foreign key on `(org_id, environment)`, so renaming an identifier carries content along (`on update cascade`) and an environment with content cannot vanish by accident. Data stays partitioned as in ADR 0002.
- Promotion and merging work between neighbours in the release order, which replaces the fixed dev → staging → production paths.
- Background work, project progress and requests that name no environment use the default one, which cannot be removed.
- Per organization rather than per project: the environment switcher is workspace-wide, and projects sharing names keeps CI settings uniform. Per-project lists would need a project column on this table and on every switcher.
