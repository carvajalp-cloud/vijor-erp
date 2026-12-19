## Who

- Executes: the owner, or a person the owner names, with SSH access to the host (key-based, from an allow-listed IP).
- Approves: the owner, for every production deploy (`deploy.sh prod` asks to type `prod`).
- Never executed by an assistant or a CI job without the owner's confirmation (`.github/workflows/deploy.yml` stays
  inert until the owner creates the repository and the `DEPLOY_ENABLED` variable).

