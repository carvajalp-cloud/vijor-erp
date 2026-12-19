### 6. Validate the configuration (nothing starts)

```bash
bash infra/compose/vijor.sh prod --profile obs config -q && echo CONFIG OK      # staging: vijor.sh staging config -q
```

A missing required value prints `set <VAR>`; fix the env file, never the compose files.

