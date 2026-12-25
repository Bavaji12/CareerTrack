# Owner-Approved Remote Migration Reconciliation

This procedure is for a project owner only. It does not apply migrations or access remote databases automatically.

## Findings

The repository contains two legacy upgrade migrations with overlapping names:

- `20261224_careertrack_upgrade.sql`
- `20261224000100_careertrack_upgrade.sql`

The second migration was modified to be more idempotent and changes trigger/policy creation semantics. A remote migration history may already contain the legacy `20261224_careertrack_upgrade.sql` version. Renaming or editing an already-applied migration can make Supabase migration history diverge or cause an unknown/duplicate migration state.

Do not edit, rename, squash, or backfill these files without an owner-approved reconciliation plan.

## Before a remote migration

1. Use the owner-approved remote project only.
2. Export the migration history and compare it with repository filenames and checksums.
3. Confirm whether `20261224_careertrack_upgrade.sql` is already applied.
4. If it is already applied, keep that version immutable and add a new timestamped forward migration for any remaining compatibility change.
5. If it is absent, apply the chain only after staging and reviewing the complete migration set on a disposable database.
6. Do not use the legacy duplicate as a replacement for a remote migration that is already recorded.

## Optional Supabase CLI commands

Run these only against an owner-selected local or owner-approved remote project:

```bash
supabase migration list --linked
supabase db diff --linked --schema public
```

These commands inspect migration state or diff schema; they do not apply production migrations.
