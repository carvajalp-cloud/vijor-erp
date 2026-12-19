### 4. The secret files (compose secrets)

Per `infra/compose/secrets/README.md` (uid of the reading container, mode 400). Ownership: the age identity
`backup_age_identity.txt` is owned by **10001** (ops); `ops_alert_webhook_secret`, `kuma_metrics_key` and
`alert_smtp_password` by **65534** (Alertmanager / Prometheus); every file mode **400**, the directory 700. A file
owned by another uid makes that container fail to start or to authenticate. Every file must exist before `up` (empty
is fine for one not used yet).

```bash
install -d -m 700 infra/compose/secrets/prod && umask 077
# ops_alert_webhook_secret = the SAME value as OPS_ALERT_WEBHOOK_SECRET in the env file (copied without printing it):
grep -E '^OPS_ALERT_WEBHOOK_SECRET=' infra/compose/.env.production | cut -d= -f2- | tr -d '\n' > infra/compose/secrets/prod/ops_alert_webhook_secret
: > infra/compose/secrets/prod/kuma_metrics_key            # filled after the Kuma import (observability.md)
nano infra/compose/secrets/prod/alert_smtp_password        # SMTP relay password of the e-mail fallback (S10)
: > infra/compose/secrets/prod/backup_age_identity.txt     # age identity: see backup-restore.md "Key custody" (O5)
sudo chown 10001:10001 infra/compose/secrets/prod/backup_age_identity.txt
sudo chown 65534:65534 infra/compose/secrets/prod/ops_alert_webhook_secret infra/compose/secrets/prod/kuma_metrics_key infra/compose/secrets/prod/alert_smtp_password
sudo chmod 400 infra/compose/secrets/prod/*
```

