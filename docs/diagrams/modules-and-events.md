# Modules, infrastructure and events (Mermaid)

Render in VS Code with a Mermaid preview extension, or on GitHub. Phase 8 (ADR-0016): the monitoring service was retired; Vijor NetOps (an external product with Tactical RMM, link probes, carrier claims and its own WhatsApp number) reaches the ERP only through `integraciones`.

## 1. System context — who talks to whom

Solid arrows = synchronous (REST over Caddy, or direct infrastructure calls). Dotted = OIDC. Services talk to each other **only** through NATS.

```mermaid
flowchart LR
  subgraph edge["Edge"]
    caddy["Caddy (TLS, one host per app, /api/&lt;module&gt; routing)"]
    kc["Keycloak (SSO, realm vijor)"]
  end

  subgraph apps["Front ends (Next.js 15)"]
    web["apps/web — public site"]
    erp["apps/erp — internal"]
    portal["apps/portal — customers"]
    tec["apps/tecnico — technicians PWA"]
  end

  subgraph svc["Services (NestJS 11) — one database each"]
    catalogo
    ventas
    clientes
    mesa
    integ["integraciones"]
    notif["notificaciones"]
    fact["facturacion"]
    conta["contabilidad"]
    merc["mercadeo"]
    rep["reportes"]
  end

  subgraph infra["Infrastructure (internal network only)"]
    nats[("NATS JetStream — one stream per module")]
    pg[("Postgres 16 — 10 databases, 10 roles")]
    redis[("Redis — BullMQ queues and schedules")]
    minio[("Garage — S3 buckets")]
    goten["Gotenberg — HTML to PDF"]
    otel["OTel collector → Grafana / Loki / Prometheus / Tempo"]
  end

  subgraph ext["External systems"]
    netops["Vijor NetOps (Tactical RMM, link probes, carrier claims, own WhatsApp)"]
    wa["WhatsApp Cloud API (Meta)"]
    pac["PAC (DGI e-invoice) — adapter"]
    gw["Payment gateways (Yappy, ACH, card) — adapters"]
    graph["Microsoft Graph"]
    blob["Azure Blob — backups"]
  end

  caddy --> web
  caddy --> erp
  caddy --> portal
  caddy --> tec
  kc -.->|OIDC| erp
  kc -.->|OIDC| portal
  kc -.->|OIDC| tec

  web -->|read plans, promos, flags| catalogo
  web -->|leads, visit requests| ventas
  erp --> svc
  portal --> svc
  tec --> mesa

  svc <-->|publish / consume| nats
  svc --> pg
  svc --> otel
  mesa --> redis
  fact --> redis
  notif --> redis
  rep --> redis
  ventas --> minio
  mesa --> minio
  fact --> minio
  rep --> minio
  ventas --> goten
  fact --> goten
  rep --> goten
  clientes -->|create customer user| kc

  netops -->|signed webhooks: tickets, usage, access, controls, reports| integ
  integ -->|API: customer snapshot PUT, controls poll| netops
  wa -->|webhooks| notif
  notif -->|send| wa
  gw -->|webhooks| fact
  fact -->|charge| gw
  pac -->|webhooks| fact
  fact -->|emit| pac
  portal -->|M365 users| graph
  pg --> blob
  minio --> blob
```

## 2. Event flows — the business in motion

Each edge is a NATS subject `<module>.<entity>.<event>.v1` (full catalogue with payloads in `../events-catalog.md`).

```mermaid
flowchart TB
  classDef svc fill:#eef3ff,stroke:#2E5BFF,color:#111
  classDef ext fill:#f6f0ff,stroke:#30098B,color:#111
  catalogo:::svc
  ventas:::svc
  clientes:::svc
  mesa:::svc
  integ["integraciones"]:::svc
  notif["notificaciones"]:::svc
  fact["facturacion"]:::svc
  conta["contabilidad"]:::svc
  merc["mercadeo"]:::svc
  rep["reportes"]:::svc
  web["apps/web (ISR revalidate)"]:::ext

  %% catalogue
  catalogo -->|catalogo.plan.actualizado / promocion.actualizada / promocion.agotada / flag.cambiado| web
  catalogo -->|catalogo.plan.actualizado| ventas
  catalogo -->|catalogo.plan.actualizado / regla_descuento.actualizada| fact

  %% sales → everyone
  ventas -->|ventas.lead.creado| notif
  ventas -->|ventas.visita.solicitada| mesa
  mesa -->|mesa.visita.confirmada / rechazada| ventas
  mesa -->|mesa.visita.confirmada| notif
  ventas -->|ventas.contrato.firmado| clientes
  ventas -->|ventas.promocion.consumida| catalogo
  ventas -->|ventas.cotizacion.enviada / contrato.firmado| notif

  %% customers = source of truth
  clientes -->|clientes.cuenta.creada / contrato.activado| fact
  clientes -->|clientes.cuenta.creada / contrato.activado| mesa
  clientes -->|clientes.cuenta.* / contrato.activado / cancelado / renovado| integ
  clientes -->|clientes.contrato.por_vencer / renovado / cancelado| fact
  clientes -->|clientes.contrato.por_vencer / cancelado| notif
  clientes -->|clientes.usuarios.actualizados| fact

  %% Vijor NetOps (through integraciones, Phase 8) → helpdesk, customers, reports; no technical notice from the ERP
  integ -->|integraciones.ticket.solicitado / ticket.actualizado| mesa
  integ -->|integraciones.uso.mensual (devicesCounted)| clientes
  integ -->|integraciones.acceso.registrado / informe_tecnico.publicado / consulta.registrada| rep

  %% helpdesk
  mesa -->|mesa.ticket.creado / actualizado / resuelto / cerrado| notif
  mesa -->|mesa.sla.incumplido| fact
  mesa -->|mesa.visita_extra.requerida| ventas
  mesa -->|mesa.ticket.* / sla.* / visita.*| rep

  %% notifications inbox
  notif -->|notificaciones.whatsapp.recibido| mesa
  notif -->|notificaciones.whatsapp.recibido (unknown sender, never a BAJA/STOP from a non-customer)| ventas

  %% billing
  fact -->|facturacion.factura.emitida / pago.registrado / nota_credito.emitida / reembolso.procesado| conta
  fact -->|facturacion.factura.emitida / pago.registrado / nota_credito.emitida / reembolso.procesado| merc
  fact -->|facturacion.factura.emitida / cobro.fallido / cuenta.suspendida / reactivada| notif
  fact -->|facturacion.cuenta.suspendida / reactivada| clientes
  fact -->|facturacion.cuenta.suspendida / reactivada| mesa
  fact -->|facturacion.factura.* / suscripcion.*| rep

  %% accounting (Phase 6, ADR-0014): entries are not events; these drive internal and accountant messages
  clientes -->|clientes.cuenta.creada / cuenta.actualizada (company, RUC, DV only)| conta
  conta -->|contabilidad.asiento.pendiente / periodo.cerrado / periodo.reabierto| notif

  %% marketing (Phase 6): mercadeo never talks to a provider; notificaciones is the only sender
  ventas -->|ventas.lead.creado (attribution.firstTouch) / lead.actualizado / visita.solicitada / cotizacion.enviada / cotizacion.aceptada / contrato.firmado| merc
  clientes -->|clientes.cuenta.creada / cuenta.actualizada / contrato.activado / contrato.cancelado| merc
  merc -->|mercadeo.mensaje.solicitado / consentimiento.cambiado| notif
  notif -->|notificaciones.mensaje.enviado / mensaje.fallido (correlation.sendId) / whatsapp.recibido / preferencia.cambiada| merc

  %% reports
  rep -->|reportes.reporte_mensual.generado / fallido| notif
```

## 3. Golden path — from the web form to the first invoice

```mermaid
sequenceDiagram
  autonumber
  participant W as apps/web
  participant V as ventas
  participant M as mesa
  participant N as notificaciones
  participant C as clientes
  participant K as Keycloak
  participant F as facturacion
  participant R as reportes

  W->>V: POST /api/ventas/v1/leads { contact, need, visitSlotWanted }
  V-->>N: ventas.lead.creado
  V-->>M: ventas.visita.solicitada { leadId, wantedAt }
  M->>M: reserve first real technician slot (2 h)
  M-->>V: mesa.visita.confirmada { visitId, at, technicianId }
  M-->>N: mesa.visita.confirmada
  N->>N: WhatsApp confirmation now; reminder job (BullMQ) 24 h before
  Note over V: visit done → quote from catalogo prices → contract PDF (Gotenberg → MinIO) → digital signature + NDA
  V-->>C: ventas.contrato.firmado { leadId, planCode, term 12m, promoCode?, internetContract? }
  V-->>catalogo: ventas.promocion.consumida (if the free-installation promo applied)
  C->>K: create customer user (role cliente, attribute accountId)
  C-->>F: clientes.contrato.activado { accountId, planCode, users, startAt, endAt }
  C-->>M: clientes.contrato.activado (SLA policy, included visits)
  C-->>integraciones: clientes.contrato.activado (customer snapshot → Vijor NetOps)
  F->>F: subscription + first invoice (guarantee flag, promo, combo rule)
  F-->>N: facturacion.factura.emitida { invoiceId, pdfUrl, dueAt }
  F-->>R: facturacion.factura.emitida
  N->>N: email + WhatsApp with invoice link
```

## 4. Reliability inside one service (the shape every service shares)

```mermaid
flowchart LR
  api["HTTP handler / job"] -->|same DB transaction| db[("service database")]
  db --> tbl["business tables"]
  db --> outbox["outbox (event rows)"]
  relay["outbox relay (service-kit)"] -->|publish, Nats-Msg-Id = event id| nats[("JetStream")]
  outbox --> relay
  nats -->|durable pull consumer| consumer["consumer (service-kit)"]
  consumer -->|insert event id first| inbox["inbox (idempotency)"]
  consumer --> handler["handler → business tables"]
```

## 5. Phase 6 — from an ad click to the accountant's file

```mermaid
sequenceDiagram
  autonumber
  participant B as Browser (apps/web)
  participant V as ventas
  participant MK as mercadeo
  participant N as notificaciones
  participant F as facturacion
  participant CT as contabilidad
  participant P as apps/portal

  B->>B: localStorage vijor_atr_v1 {first, last} (90 days, first-party)
  B->>V: POST /api/leads { attribution: {…last, firstTouch} }
  V-->>MK: ventas.lead.creado (initiated_by_contact → seguimiento_lead_nuevo, if active)
  MK->>MK: sweep inside the Panamá send window (holidays, per-person caps, one channel)
  MK-->>N: mercadeo.mensaje.solicitado { sendId, rendered body + footer, unsubscribeUrl? }
  N->>N: suppression check → mercadeo_mensaje (simulated outside prod, Reply-To, List-Unsubscribe)
  N-->>MK: notificaciones.mensaje.enviado { correlation.sendId }
  Note over N: "BAJA" by WhatsApp → marketing_suppressions + preferencia.cambiada (customer: also whatsapp.recibido → mesa ticket)
  P->>MK: POST /public/preferences/:token/opt-out (e-mail link)
  MK-->>N: mercadeo.consentimiento.cambiado {baja}
  Note over V,F: quote → signature → contract → invoice → payment (Phases 2–4)
  F-->>CT: facturacion.factura.emitida / pago.registrado
  CT->>CT: source_documents (business key) → roles → accounts → balanced entry in the open Panamá month
  F-->>MK: facturacion.* → attribution: contracts, invoiced, collected per first/last touch
  CT->>CT: close month (ended, nothing pending, lag 0) → CSV exports with sha256
  CT-->>N: contabilidad.periodo.cerrado → e-mail to the accountant
```