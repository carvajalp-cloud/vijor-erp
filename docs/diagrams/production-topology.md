# Production topology (Mermaid) — Phase 7, ADR-0015

Render in VS Code with a Mermaid preview extension, or on GitHub. **Prepared, not deployed**: nothing below runs
anywhere until the owner decides the hosting (T1 recommended, T2 fallback) and confirms each deploy.

## 1. T1 — own production host (recommended)

The containerized edge owns 80/443 and carries the public hostnames as network aliases (internal calls to
`https://id.<apex>` hairpin to it). The old host keeps serving `www.vijornetworks.com`, `lajavrac.com` and
`vilmia.com` with their 301s, untouched.

```mermaid
flowchart LR
  internet(("Internet"))
  subgraph old["Old host (untouched)"]
    hostcaddy["host Caddy: www.vijornetworks.com, lajavrac.com, vilmia.com → 301 https://vijornetworks.com/"]
  end
  subgraph prod["Production host — project vijor-prod (4 vCPU / 16 GB)"]
    subgraph edgeNet["network edge (172.30.70.0/24)"]
      edge["vijor/edge (Caddy + rate limit)\n80/443 · ACME · headers · CSP"]
    end
    subgraph backend["network backend"]
      web["web :3100"]
      erp["erp :3101"]
      portal["portal :3102"]
      tecnico["tecnico :3103"]
      kc["keycloak :8080"]
      svcs["10 services :3000\ncatalogo ventas clientes mesa integraciones\nnotificaciones facturacion contabilidad mercadeo reportes"]
      gotenberg["gotenberg"]
      ops["vijor/ops daemon\nbackup 02:00 · drill day 1 04:00"]
      obs["obs profile: prometheus, alertmanager,\nloki, tempo, grafana, otel, node/nats exporters, uptime-kuma"]
    end
    subgraph data["network data (internal, no egress)"]
      pg[("postgres 16\n11 databases")]
      nats[("nats JetStream")]
      redis[("redis")]
      garage[("garage S3")]
    end
  end
  azure[("Azure Blob\n(age-encrypted sets)")]
  ext["WhatsApp Cloud API · SMTP 587 · Microsoft Graph\nPAC · Yappy/card/ACH · Vijor NetOps (via integraciones)"]

  internet -->|"vijornetworks.com, erp., portal., tecnico., id., api., grafana., status."| edge
  internet -.->|"www, lajavrac.com, vilmia.com"| hostcaddy
  edge --> web & erp & portal & tecnico & kc
  edge -->|"api.: 4 webhook routes only"| svcs
  web & erp & portal & tecnico -->|"server-side only"| svcs
  svcs --> pg & nats & redis & garage
  svcs --> gotenberg
  svcs -->|"real adapters (prod)"| ext
  ops --> pg & garage & kc
  ops -->|"rclone (SAS / connection string from env)"| azure
  obs -->|"scrape /metrics"| svcs
  obs -->|"alerts → POST /api/v1/ops/alerts"| svcs
```

Phase 8 (ADR-0016): the monitoring service was retired; integraciones runs in every environment (simulated until Vijor NetOps is real) and no component is absent by default.

## 2. T2 — behind today's host Caddy (fallback, after a resize)

```mermaid
flowchart LR
  internet(("Internet")) --> hostcaddy["host Caddy (TLS)\nlajavrac / vilmia / www blocks byte-for-byte unchanged\nvijornetworks.com + new subdomains → 127.0.0.1:8088"]
  hostcaddy --> edge["vijor/edge (mode behind_host)\n127.0.0.1:8088, trusts X-Forwarded-For from private ranges"]
  edge --> apps["web · erp · portal · tecnico · keycloak · api webhooks"]
  apps -.->|"extra_hosts id.&lt;apex&gt;:host-gateway"| hostcaddy
```

## 3. Deploy order (consumer first, `infra/deploy/order.txt`)

```mermaid
flowchart LR
  infra["infra: postgres nats nats-init redis garage garage-init keycloak gotenberg"] --> c1["catalogo (no seed)"]
  c1 --> c2["clientes · notificaciones"] --> c3["mesa"] --> c4["ventas"] --> c5["facturacion"] --> c6["reportes"]
  c6 --> c7["integraciones (Phase 8)"] --> c8["contabilidad (lag 0)"] --> c9["mercadeo (lag 0)"]
  c9 --> post["post: catalogo republish · mesa extra-visits republish · [clientes republish]"]
  post --> apps["erp · portal · tecnico · web (last)"] --> edge["edge"] --> ops["ops"] --> obs["obs (prod)"]
```

## 4. Backup and restore drill

```mermaid
sequenceDiagram
  participant D as ops daemon
  participant P as postgres / garage / keycloak
  participant T as target (local | Azure Blob)
  D->>P: pg_dump -Fc per database, globals, bucket tars, realm export
  D->>D: sha256 (plaintext) → age -r <owner public key> → sha256 (ciphertext)
  D->>T: <env>/<setId>/… objects, manifest.json, DONE = sha256(manifest)
  D->>T: retention 7 daily / 4 weekly / 12 monthly / 5 yearly
  Note over D,T: monthly, day 1 04:00 Panamá
  D->>T: download newest complete set, verify both hashes
  D->>P: pg_restore into drill_<db>_<stamp>, compare row counts, check objects and realm clients
  D->>P: drop drill databases (always)
  D->>T: drill/<stamp>.json + .md next to the set
```
