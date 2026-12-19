### 13. Daily operation notes

- Never `docker compose down -v` (deletes the data volumes). `vijor.sh prod down` without `-v` stops everything.
- Logs: `bash infra/compose/vijor.sh prod logs --tail 200 <component>`; in Grafana → Explore → Loki (prod).
- Container memory/CPU: `docker stats --no-stream`.

