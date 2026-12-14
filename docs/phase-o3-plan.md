# Fase O3 — Autodiagnóstico y agente de WhatsApp con IA

Spec del 12-12-2026: §3 (flujos, paso 3 «autodiagnóstico desde la caja» y pasos del agente), §6 (Workers y Pages, VM 2), §7 (API) y §8 (ciberseguridad).

## Lo que ya existe
- `notificaciones` recibe y envía WhatsApp (Cloud API) con firma `X-Hub-Signature-256`, idempotencia y conversación por cliente o lead. Hoy está en modo simulado: faltan las credenciales de Meta.
- Los servicios validan tokens de Keycloak (`azp` → `clientId`, roles de realm). Ya hay un cliente de servicio (`clientes-service`).
- Puerta mTLS (O2): tunnel → apps `127.0.0.1:8080` → núcleo `:8443`.

## Decisiones
- **Apps en Cloudflare (web, autodiagnóstico): un secreto HMAC propio por app** (`SITE_LEADS_HMAC_SECRET`, `SITE_DIAG_HMAC_SECRET`), con firma, Turnstile y límite por IP en el borde.
- **Apps en contenedor (agente): cliente confidencial de Keycloak con service account** y un rol propio de permiso mínimo (`app_diagnostico`, `app_agente`). Los servicios ya saben validarlo; no hace falta otra pieza. El secreto vive solo en la bóveda (Worker secret o archivo de secretos del contenedor).
- **Fotos de facturas en el Garage de Oracle** (ya existe, cifrado, dentro de lo gratis). Se borran a los 90 días si el lead no cierra. R2 queda para después.
- **El agente no toca la base**: corre como contenedor en la VM de apps, sin puertos abiertos, y solo habla con la puerta (con su token) y con el proveedor de IA.
- **Nada se enciende sin credenciales**: el agente y el envío real arrancan en modo simulado, como `notificaciones`.

## Pasos
| # | Qué | Dónde | Necesita de Pablo |
|---|---|---|---|
| O3.1 | Tokens por app: clientes `app-diagnostico` y `app-agente`, roles mínimos, guardas en los endpoints | Keycloak, service-kit | — |
| O3.2 ✓ | `POST /diagnosticos` en ventas: respuestas, resultado de la prueba de conexión, foto de la factura; queda en la ficha del lead; si falla, tarea a la vendedora | ventas, ERP | — |
| O3.3 ✓ (sin desplegar) | App de autodiagnóstico: enlace firmado por lead, prueba de conexión propia contra el Worker, foto de la factura, 5 preguntas; Turnstile y límite por IP | Worker en Cloudflare | aprobado de deploy |
| O3.4 | Endpoints del agente: `GET /clientes/{telefono}`, `POST /citas`, `POST /tickets`, `GET /servicios/{cliente}/estado` | clientes, mesa, ventas | — |
| O3.5 | Agente: lee la conversación, responde con IA dentro de reglas fijas (no promete velocidad, SLA ni 24/7; nunca nombra al carrier), pide RUC, manda el enlace del autodiagnóstico, agenda y abre tickets; lo que no sabe pasa a la vendedora o a Pablo | contenedor en apps | llave del proveedor de IA y tope mensual |
| O3.6 | WhatsApp real: número, app de Meta y plantillas aprobadas | Meta, bóveda | número y credenciales de Meta |

O3.1, O3.2 y O3.4 no esperan a nadie. O3.3 espera el aprobado de deploy, O3.5 la llave de IA y O3.6 a Meta.

## Reglas del agente (prueba automática)
- Mismo filtro que la web: `/mbps|velocidad|crédito|credito|sla|24\/7|24 horas/i` sobre todo texto que sale al cliente, salvo que lo escriba una persona.
- El carrier nunca aparece en un mensaje.
- Máximo de turnos de IA por conversación y por día; al pasarse, la conversación pasa a una persona.
- El costo por conversación se registra para la métrica de los 3 meses.

## Reglas de WhatsApp de Pablo (13-12-2026)

- Si el cliente escribió en las últimas 24 h, se le puede contestar. Si Vijor escribe primero, el mensaje queda
  **retenido** (`held`) hasta que un admin lo autorice en ERP → Mensajes («Enviar» / «Descartar»). Hecho en notificaciones.
- Agente IA (O3.5), obligatorio:
  - Solo ayuda sobre Vijor Networks (servicios, citas, tickets, estado del servicio, facturas). Cualquier otro tema:
    respuesta fija corta y no gasta IA.
  - Límites contra abuso por número: máx. 20 mensajes del cliente atendidos por la IA cada 24 h y 6 por 10 minutos;
    respuestas de máx. ~500 caracteres; al pasar el límite, pasa a una persona y la IA calla hasta el día siguiente.
  - Tope total US$10/mes (AGENT_MONTHLY_CAP_USD); al llegar, todo pasa a persona.
  - Nunca escribe primero: solo contesta dentro de la ventana de 24 h.

## O3.5 hecho (14-12-2026)

- El agente vive en `notificaciones` (AgentService + AgentModel con el SDK oficial, `claude-haiku-5-5`, salida JSON):
  ya recibe el WhatsApp, guarda clientes y leads, y firma el enlace del autodiagnóstico con `DIAG_LINK_SECRET`. No hizo
  falta servicio nuevo ni token entre servicios. Llega apagado (`AGENT_MODE=off`).
- Atiende prospectos y números desconocidos. Los clientes siguen con el ticket de mesa y su respuesta automática.
- Por mensaje: límites por número (20/24 h, 6/10 min), tope mensual, filtro de salida (velocidad, SLA, 24/7, crédito y
  `AGENT_BLOCKED_TERMS` = nombres del carrier, en la bóveda), respuesta de máx. 500 caracteres. Fuera de tema → texto fijo.
  Si pide persona, falla la IA o se pasa un límite → avisa al cliente y calla 24 h; la conversación queda en ERP → Mensajes.
- Tablas `agent_jobs`, `agent_turns` (costo en micro-dólares), `agent_handoffs`. ERP → Mensajes muestra modo y gasto del mes.
- Los avisos internos al número del equipo no quedan retenidos por la regla de primer contacto.
