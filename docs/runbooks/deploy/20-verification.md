## Verification

- `deploy.sh` prints the summary table and exits 0 (every selected component healthy).
- `cat infra/compose/state/<env>.tags` shows the deployed tags; `state/<env>.tags.prev` the previous ones.
- Smoke table of Step 11 all as expected; Kuma public monitors green (prod); no alert firing 30 minutes after.
- Image revision: `docker image inspect -f '{{index .Config.Labels "org.opencontainers.image.revision"}}' vijor/<name>:<tag>`
  equals the `git describe` of the release.

