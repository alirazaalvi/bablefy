<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

## UI architecture
- Keep shared workspace navigation in AppShell and page heading rhythm in PageHeader so all content screens inherit consistent layout.
- Define theme colors and font roles in src/styles.css, and load font families in the root head so styling remains centrally configurable.
- Multi-tenancy: every tenant-owned table carries org_id and RLS uses is_org_member/has_org_role; organizations are created only via the create_organization RPC. Why: database-enforced isolation between customers.
- Current tenant lives in TenantProvider (src/lib/tenant.tsx) inside the _authenticated layout; queries must key on the tenant id. Why: switching organizations must never show another tenant's cached data.
