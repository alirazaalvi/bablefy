## UI architecture
- Keep shared workspace navigation in AppShell and page heading rhythm in PageHeader so all content screens inherit consistent layout.
- Define theme colors and font roles in src/styles.css, and load font families in the root head so styling remains centrally configurable.
- Multi-tenancy: every tenant-owned table carries org_id and RLS uses is_org_member/has_org_role; organizations are created only via the create_organization RPC. Why: database-enforced isolation between customers.
- Current tenant lives in TenantProvider (src/lib/tenant.tsx) inside the _authenticated layout; queries must key on the tenant id. Why: switching organizations must never show another tenant's cached data.
