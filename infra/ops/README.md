# infra/ops — the `vijor/ops` image

Image of `tools/ops` (CONTRACT §6.4, D15–D20): backups, restores, the monthly drill, retention, and the one-shot
renderers (`obs-config` runs `ops render-obs`). Phase 7 builds it on the dev server; it is never started there as a
service (only one-shot `docker run --rm` for the drill proof and the rehearsal).

```bash
# build context = repository root (one image at a time, under the build lock on the dev server)
docker build -f infra/ops/Dockerfile -t vijor/ops:p7 --build-arg GIT_SHA=$(git describe --always --dirty) .
docker image inspect vijor/ops:p7 -f 'user={{.Config.User}} size={{.Size}}'
```

| Item | Value |
|---|---|
| Base | `node:22.23.4-alpine3.24@sha256:0e1754758c2d…` (build and runtime) |
| Tools (apk, pinned 2026-11-08 with `apk policy`) | `postgresql16-client=16.15-r0` (server is 16.15), `age=1.3.2-r1`, `rclone=1.75.2-r0`; busybox `tar` and `wget` |
| User | `10001:10001`; `/work` (scratch) and `/backups` (local target) owned by it, mode 700; `/obs-config` owned by it, mode 755 (mount point of the `obsconfig` volume that `render-obs` fills and Prometheus/Alertmanager, uid 65534, read) |
| Entry | `ENTRYPOINT ["node","dist/cli.js"]`, `CMD ["daemon"]` |
| Health | `wget -qO- http://127.0.0.1:9105/healthz` (scheduler ticked < 120 s ago) |
| Ports | 9105 internal only (`/healthz`, `/metrics`) |
| Label | `org.opencontainers.image.revision` = `git describe --always --dirty` at build time |
| Env defaults | `OPS_WORK_DIR=/work`, `BACKUP_LOCAL_DIR=/backups`, `RCLONE_CONFIG=/nonexistent/rclone.conf` (remotes only from env) |

Compose (`infra/compose/stack.yml`, compose lane): service `ops` = `vijor/ops` `daemon`, volumes `opswork:/work`
and `backups:/backups` (local target), secret `backup_age_identity` (drills/restores), `read_only: true` with
`tmpfs: /tmp`, networks `data` + `backend`, memory 512M (P) / 384M (S). Secrets come from `.env.<env>` and
`secrets/<env>/` only; nothing secret is baked into the image (the build context excludes every `.env`).

Never on the dev server: the daemon as a service, a staging/prod target, real Azure credentials.

Throwaway age key for a local drill: call `age-keygen` **without** `-o` and redirect its stdout
(`( umask 077; docker run --rm --entrypoint age-keygen vijor/ops:p7 > /tmp/vijor-p7-ops/key )`) — as uid 10001
`age-keygen -o /dev/stdout` fails with "failed to open output file /dev/stdout: file exists" and leaves the file empty.
