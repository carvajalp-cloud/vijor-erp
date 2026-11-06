# services/mesa

Help desk: the single ticket queue, the SLA clock, the technician agenda and visits (data-model.md § mesa). **Phase 1 ships the agenda slice only**: pre-sale visit slots for the public booking ("visita sin costo de 2 horas"). Tickets, SLA timers, inventory and the PWA arrive in Phase 3.

## Rules (`src/domain/agenda.ts`, tested at the minute)
- Panamá time (fixed UTC-5). Calendar of the brief: Mon–Fri 08:00–18:00 with on-site visits, Saturday 08:00–12:00 remote only.
- Pre-sale slots start at 08:00, 10:00, 13:00, 15:00; 120 min; never on a Panamá holiday (`holidays` table, seeded for 2026–2027); earliest = 20 h notice; horizon 30 days.
- Free = calendar candidates minus `tech_slots` rows (reserved, done or blocked). Double booking is impossible: unique (technician, start).

## API (`/api/v1`, Keycloak roles)
| Method | Path | Roles | Purpose |
|---|---|---|---|
| GET | `/agenda/slots` | admin, coordinador, ventas, tecnico | free slots (same list the site shows via ventas) |
| GET | `/visits?from&to` | same | visits with their slot |
| POST | `/agenda/blocks` · `/agenda/unblock` | admin, coordinador | block/unblock slots (vacation, training) |
| GET / PUT | `/calendar` | read: all roles · write: admin | opening hours, slot starts, notice, horizon, holidays |
| GET | `/technicians` | all roles | technicians |

## Events
Consumes `ventas.visita.solicitada.v1` (reserve → `mesa.visita.confirmada.v1` or `mesa.visita.rechazada.v1` with `nextAvailableAt`) and `ventas.visita.cancelada.v1` (free the slot). Publishes `mesa.agenda.cupos.v1` (snapshot of free slots) after every change and every 15 min; ventas keeps it as its read model for the public calendar.

## Run
```
cp .env.example .env
pnpm --filter @vijor/mesa db:generate   # after schema changes
pnpm --filter @vijor/mesa db:seed       # calendar + holidays + technician (the service also self-seeds on boot)
pnpm --filter @vijor/mesa dev           # http://localhost:3013/api/v1/docs
pnpm --filter @vijor/mesa test
```
