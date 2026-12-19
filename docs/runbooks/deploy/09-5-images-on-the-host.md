### 5. Images on the host

Build on the build host (never on a host serving traffic). Every image is tagged `vijor/<name>:<tag>`; web is built
**per environment** because `NEXT_PUBLIC_*` are inlined at build time (critique M6):

```bash
# build host, repository root, one image at a time
pnpm images:build                                  # services, apps (except the per-env web), ops, edge, keycloak
docker build -f apps/web/Dockerfile -t vijor/web:<tag>-prod \
  --build-arg NEXT_PUBLIC_SITE_URL=https://vijornetworks.com \
  --build-arg NEXT_PUBLIC_WHATSAPP=<507XXXXXXXX> \
  --build-arg NEXT_PUBLIC_TURNSTILE_SITE_KEY=<production site key — never a 1x/2x/3x test key> \
  --build-arg NEXT_PUBLIC_ATTRIBUTION_STORAGE=local \
  --build-arg GIT_SHA=$(git describe --always --dirty) .
# staging: -t vijor/web:<tag>-staging and NEXT_PUBLIC_SITE_URL=https://staging.vijornetworks.com + the staging site key.
# tools/docker/build-images.sh refuses a -prod/-staging web build with a Cloudflare test key unless --allow-test-keys.
```

Script form (same result; usage
`bash tools/docker/build-images.sh [--tag p7] [--variant rehearsal|staging|prod] [--allow-test-keys] [name …]`). The
script never takes the build lock itself: on a shared build host run it under `flock -o`.

```bash
NEXT_PUBLIC_SITE_URL=https://vijornetworks.com NEXT_PUBLIC_TURNSTILE_SITE_KEY=<real site key> \
NEXT_PUBLIC_WHATSAPP=<507XXXXXXXX> NEXT_PUBLIC_ATTRIBUTION_STORAGE=local \
  flock -o -w 3600 /tmp/vijor-build.lock bash tools/docker/build-images.sh --tag <tag> --variant prod web
# → vijor/web:<tag>-prod   (staging: --variant staging, staging URL and key → vijor/web:<tag>-staging)
```

Transfer (default O3, no registry): `docker save` on the build host, `docker load` on the target.

```bash
IMAGES="catalogo ventas clientes mesa integraciones notificaciones facturacion contabilidad mercadeo reportes erp portal tecnico ops edge keycloak"
docker save $(for i in $IMAGES; do echo vijor/$i:<tag>; done) vijor/web:<tag>-prod | gzip | ssh deploy@<host> 'gunzip | docker load'
# With a registry (GHCR, later): set VIJOR_REGISTRY=ghcr.io/<owner> in the env file; deploy.sh pulls.
```

Third-party images (postgres, nats, redis, garage, gotenberg, obs) are pinned by digest in `stack.yml` and pulled on
the host: `bash infra/compose/vijor.sh prod --profile obs pull --ignore-buildable` (needs `/etc/vijor-host`).

