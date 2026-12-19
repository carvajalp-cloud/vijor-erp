## Rollback/abort

- A failing component is rolled back automatically by `deploy.sh` (exit 1, summary says `rolled back`).
- Manual rollback of one component or everything: `rollback.md`.
- Data problems are not solved by a code rollback: `backup-restore.md` §Restore one database.
- Abort before anything started: Ctrl-C at the `prod` prompt (nothing changed). `vijor.sh` refuses to start anything on
  a host without `/etc/vijor-host`.

Last reviewed: 2026-11-08 (Phase 7, not yet executed)
