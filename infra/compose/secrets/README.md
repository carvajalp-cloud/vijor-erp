# infra/compose/secrets — file-based credentials (D30)

Everything under `secrets/<env>/` is gitignored and lives only on the host of that environment. `<env>` is the
`ENV_NAME` of the env file: `staging` or `prod` (the rehearsal uses throwaway files in its `/tmp` work dir).

| File | Used by (container uid) | Content | Inventory |
|---|---|---|---|
| `backup_age_identity.txt` | `ops` (10001) — restores and the monthly drill | the age **private** identity (`AGE-SECRET-KEY-1…`); default (D16): kept on the host read-only (owner 10001, mode 400) so the monthly daemon drill runs; alternatives (a drill-only second key, or an empty file + manual drill) in `docs/runbooks/backup-restore.md` §Key custody | S19 |
| `ops_alert_webhook_secret` | `alertmanager` (65534) | the Bearer secret Alertmanager sends to notificaciones — **same value** as `OPS_ALERT_WEBHOOK_SECRET` in `.env.<env>` | S21 |
| `kuma_metrics_key` | `prometheus` (65534) | Uptime Kuma API key used as basic-auth password for `/metrics` | S22 |
| `alert_smtp_password` | `alertmanager` (65534) | SMTP relay password of the direct e-mail fallback (port 587) | S10 |

Compose (without Swarm) bind-mounts these files as they are on disk, so each file must be readable by the uid
of the container that reads it — and by nobody else:

```bash
install -d -m 700 infra/compose/secrets/prod
umask 077
# write each value without echoing it (e.g. from the password manager), then:
sudo chown 10001:10001 infra/compose/secrets/prod/backup_age_identity.txt
sudo chown 65534:65534 infra/compose/secrets/prod/ops_alert_webhook_secret infra/compose/secrets/prod/kuma_metrics_key infra/compose/secrets/prod/alert_smtp_password
sudo chmod 400 infra/compose/secrets/prod/*
```

Every secret file referenced by `stack.yml` must exist before `up` (an empty file is fine for one you do not use
yet; an empty `backup_age_identity.txt` disables the daemon drill — see §Key custody).

Readers by uid: `kuma_metrics_key` is read by Prometheus (uid 65534, `/run/secrets/kuma_metrics_key` in
`prometheus.yml`); `ops_alert_webhook_secret` and `alert_smtp_password` are read by Alertmanager (uid 65534,
`/run/secrets/…` in the rendered `alertmanager.yml`); `backup_age_identity.txt` by ops (uid 10001). A file owned
by any other uid with mode 400 makes that container fail to start or to authenticate. Never commit, copy to OneDrive or paste
these values anywhere; rotation steps are in `docs/runbooks/credential-rotation.md`.
