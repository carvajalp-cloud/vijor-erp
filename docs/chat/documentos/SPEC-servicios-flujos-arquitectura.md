# Vijor Networks · Especificación de servicios, flujos y arquitectura

_12 de diciembre de 2026_

## 1. Decisiones

- Vijor prueba 3 meses seis servicios para pymes, más Internet empresarial, Microsoft 365 y venta de equipos.
- NetOps es una herramienta externa y no forma parte del flujo; solo se prevén sus API.
- Todo lo repetible lo hace la automatización; Pablo aprueba y verifica. Sin visitas de venta.
- Cada app en su anillo y contenedor; el ERP solo se alcanza por la puerta de API.
- No hagas deploy a ningún servidor sin la confirmación de Pablo. Secretos solo en la bóveda, nunca en el repositorio. El carrier nunca se nombra al cliente fuera del contrato.

## 2. Servicios

| Servicio | Precio | Qué es |
|---|---|---|
| Internet vigilado | US$25/mes por sitio | Gateway en el local; si el enlace falla, Vijor avisa por WhatsApp y reclama al proveedor. |
| Siempre en línea | US$20/mes + segunda conexión | Respaldo automático: si cae el enlace principal, el local pasa solo al segundo. |
| Seguridad administrada | US$35/mes por sitio | Bloqueo de amenazas y sitios de fraude; red de clientes separada de la caja. |
| Asistente 24/7 y M365 | US$7/mes por usuario | Agente de WhatsApp a cualquier hora y administración de Microsoft 365. |
| Wifi con portal y reseñas | US$39/mes por local | Página de bienvenida con la marca del local que invita a dejar reseña en Google. |
| Internet Vijor | Según zona y velocidad | Vijor instala, vigila y factura el internet en una sola factura. |
| Internet empresarial | Propuesta a la medida | Enlace dedicado con SLA para empresas medianas. |
| Microsoft 365 | Según licencias | Venta y administración de licencias. |
| Venta de equipos | Según cotización | Equipos del catálogo de Intcomex, comprados al cerrar cada venta. |

## 3. Roles

| Rol | Responsabilidad |
|---|---|
| Cliente | El negocio que contrata. Hace el autodiagnóstico, firma, paga y usa el servicio. |
| Automatización | Las apps de Vijor: web, agente de WhatsApp, ERP, monitor y conectores. Hace todo lo repetible. |
| Vendedora | Seguimiento y cierre; resuelve por WhatsApp los autodiagnósticos que fallan. |
| Pablo | Aprueba compras, cuentas de M365 y precios de enlaces; verifica y envía reclamos y pedidos a carriers; atiende lo que el agente no resuelve. |
| Instalador | Subcontratado. Recoge el equipo en Intcomex, prepara el gateway, instala y firma el acta en la app de campo. |
| Terceros | Intcomex, carriers y Microsoft. Responden cotizaciones, instalan enlaces o activan licencias. |

## 4. Anillos

1. Borde Cloudflare: web pública, autodiagnóstico, portal (clientes y campo), portal wifi.
2. Conectores, un contenedor por app: agente WhatsApp, monitor de enlaces (UniFi), conector M365, pagos y factura, correo saliente.
3. Puerta de API: token por app, permiso mínimo, mTLS.
4. ERP y PostgreSQL sin IP pública.
Transversal: MFA y Cloudflare Access, bóveda, registros con alertas, respaldos fuera de Oracle.

## 5. Flujos por servicio

### Internet vigilado

| # | Cuándo | Quién | Paso | App |
|---|---|---|---|---|
| | | | **Captación** | |
| 1 | Día 0 | Cliente | Escribe por WhatsApp o llena la web | Web · WhatsApp |
| 2 | Día 0 | Automatización | Registra y confirma que es negocio (RUC) | Agente WhatsApp |
| 3 | Día 0 | Cliente | Autodiagnóstico desde la caja con su celular | Autodiagnóstico |
| 4 | Día 0 | Automatización | Informe y cotización en minutos | ERP · WhatsApp |
| 5 | Días 1–5 | Vendedora | Seguimiento y cierre | Portal |
| | | | **Contrato y cobro** | |
| 6 | Al aceptar | Cliente | Firma y paga la instalación | Portal · Pasarela |
| 7 | Al pagar | Automatización | Factura electrónica DGI | Pagos y factura |
| | | | **Compra e instalación** | |
| 8 | Al pagar | Automatización | Pide cotización a Intcomex por correo | Correo saliente |
| 9 | Día +1 | Terceros | Intcomex envía la cotización | Correo |
| 10 | Día +1 | Pablo | Aprueba la orden de compra | Portal |
| 11 | Día +2 | Instalador | Recoge y prepara el gateway | App de campo · UniFi |
| 12 | Días +3 a +5 | Instalador | Instala, prueba y firma el acta | App de campo |
| 13 | Al instalar | Automatización | Activa el servicio y da la bienvenida | ERP · WhatsApp |
| | | | **Operación** | |
| 14 | Al ocurrir | Automatización | Detecta la caída en la nube UniFi | Monitor de enlaces |
| 15 | Al ocurrir | Automatización | Avisa al cliente por WhatsApp | Agente |
| 16 | Al ocurrir | Pablo | Verifica el reclamo ya armado y lo envía | Correo saliente |
| 17 | Hasta cerrar | Automatización | Sigue el reclamo hasta cerrarlo | ERP · Portal |
| | | | **Cada mes** | |
| 18 | Cada mes | Automatización | Cobra, factura e informe mensual | Pagos · ERP |
| 19 | Si aplica | Pablo | Decide si hay atraso de más de 15 días | Portal |

### Siempre en línea

| # | Cuándo | Quién | Paso | App |
|---|---|---|---|---|
| | | | **Captación** | |
| 1 | Día 0 | Cliente | Escribe por WhatsApp o llena la web | Web · WhatsApp |
| 2 | Día 0 | Automatización | Registra y confirma que es negocio (RUC) | Agente WhatsApp |
| 3 | Día 0 | Cliente | Autodiagnóstico desde la caja con su celular | Autodiagnóstico |
| 4 | Día 0 | Automatización | Informe y cotización en minutos | ERP · WhatsApp |
| 5 | Días 1–5 | Pablo | Valida la segunda conexión (4G/5G u otro enlace) | Portal |
| 6 | Días 1–5 | Vendedora | Seguimiento y cierre | Portal |
| | | | **Contrato y cobro** | |
| 7 | Al aceptar | Cliente | Firma y paga la instalación | Portal · Pasarela |
| 8 | Al pagar | Automatización | Factura electrónica DGI | Pagos y factura |
| | | | **Compra e instalación** | |
| 9 | Al pagar | Automatización | Pide cotización a Intcomex por correo | Correo saliente |
| 10 | Día +1 | Terceros | Intcomex envía la cotización | Correo |
| 11 | Día +1 | Pablo | Aprueba la orden de compra | Portal |
| 12 | Día +2 | Instalador | Recoge y prepara el gateway (doble WAN) | App de campo · UniFi |
| 13 | Días +3 a +5 | Instalador | Instala, prueba y firma el acta | App de campo |
| 14 | Al instalar | Automatización | Activa el servicio y da la bienvenida | ERP · WhatsApp |
| | | | **Operación** | |
| 15 | Al ocurrir | Automatización | Cambia solo al respaldo y lo registra | Gateway · Monitor |
| 16 | Al ocurrir | Automatización | Avisa «estás en respaldo» | Agente |
| 17 | Al ocurrir | Pablo | Verifica el reclamo ya armado y lo envía | Correo saliente |
| | | | **Cada mes** | |
| 18 | Cada mes | Automatización | Cobra, factura e informe mensual | Pagos · ERP |
| 19 | Si aplica | Pablo | Decide si hay atraso de más de 15 días | Portal |

### Seguridad administrada

| # | Cuándo | Quién | Paso | App |
|---|---|---|---|---|
| | | | **Captación** | |
| 1 | Día 0 | Cliente | Escribe por WhatsApp o llena la web | Web · WhatsApp |
| 2 | Día 0 | Automatización | Registra y confirma que es negocio (RUC) | Agente WhatsApp |
| 3 | Día 0 | Cliente | Autodiagnóstico desde la caja con su celular | Autodiagnóstico |
| 4 | Día 0 | Automatización | Informe y cotización en minutos | ERP · WhatsApp |
| 5 | Días 1–5 | Vendedora | Seguimiento y cierre | Portal |
| | | | **Contrato y cobro** | |
| 6 | Al aceptar | Cliente | Firma y paga la instalación | Portal · Pasarela |
| 7 | Al pagar | Automatización | Factura electrónica DGI | Pagos y factura |
| | | | **Compra e instalación** | |
| 8 | Al pagar | Automatización | Pide cotización a Intcomex por correo | Correo saliente |
| 9 | Día +1 | Terceros | Intcomex envía la cotización | Correo |
| 10 | Día +1 | Pablo | Aprueba la orden de compra | Portal |
| 11 | Día +2 | Instalador | Recoge y prepara el gateway (IPS y filtro) | App de campo · UniFi |
| 12 | Días +3 a +5 | Instalador | Instala, prueba y firma el acta | App de campo |
| 13 | Al instalar | Automatización | Activa el servicio y da la bienvenida | ERP · WhatsApp |
| | | | **Operación** | |
| 14 | Siempre | Automatización | Bloquea amenazas sin intervención | Gateway |
| 15 | Al ocurrir | Pablo | Atiende alertas graves y cambios pedidos | Portal |
| 16 | Cada mes | Automatización | Informe de amenazas del mes | Monitor · ERP |
| | | | **Cada mes** | |
| 17 | Cada mes | Automatización | Cobra, factura e informe mensual | Pagos · ERP |
| 18 | Si aplica | Pablo | Decide si hay atraso de más de 15 días | Portal |

### Wifi con portal y reseñas

| # | Cuándo | Quién | Paso | App |
|---|---|---|---|---|
| | | | **Captación** | |
| 1 | Día 0 | Cliente | Escribe por WhatsApp o llena la web | Web · WhatsApp |
| 2 | Día 0 | Automatización | Registra y confirma que es negocio (RUC) | Agente WhatsApp |
| 3 | Día 0 | Cliente | Autodiagnóstico desde la caja con su celular | Autodiagnóstico |
| 4 | Día 0 | Automatización | Informe y cotización en minutos | ERP · WhatsApp |
| 5 | Días 1–5 | Vendedora | Seguimiento y cierre | Portal |
| 6 | Al cerrar | Automatización | Pide logo y enlace de reseñas | Agente |
| | | | **Contrato y cobro** | |
| 7 | Al aceptar | Cliente | Firma y paga la instalación | Portal · Pasarela |
| 8 | Al pagar | Automatización | Factura electrónica DGI | Pagos y factura |
| 9 | Al pagar | Automatización | Publica la página del local | Portal wifi |
| | | | **Compra e instalación** | |
| 10 | Al pagar | Automatización | Pide cotización a Intcomex por correo | Correo saliente |
| 11 | Día +1 | Terceros | Intcomex envía la cotización | Correo |
| 12 | Día +1 | Pablo | Aprueba la orden de compra | Portal |
| 13 | Día +2 | Instalador | Recoge y prepara el gateway (red de invitados + AP) | App de campo · UniFi |
| 14 | Días +3 a +5 | Instalador | Instala, prueba y firma el acta | App de campo |
| 15 | Al instalar | Automatización | Activa el servicio y da la bienvenida | ERP · WhatsApp |
| | | | **Operación** | |
| 16 | Siempre | Cliente | Sus visitantes se conectan y dejan reseña | Portal wifi |
| 17 | Cada mes | Automatización | Informe de visitas y reseñas | Monitor · ERP |
| | | | **Cada mes** | |
| 18 | Cada mes | Automatización | Cobra, factura e informe mensual | Pagos · ERP |
| 19 | Si aplica | Pablo | Decide si hay atraso de más de 15 días | Portal |

### Asistente 24/7 y M365

| # | Cuándo | Quién | Paso | App |
|---|---|---|---|---|
| | | | **Captación** | |
| 1 | Día 0 | Cliente | Escribe por WhatsApp o llena la web | Web · WhatsApp |
| 2 | Día 0 | Automatización | Registra y confirma que es negocio (RUC) | Agente WhatsApp |
| 3 | Día 0 | Cliente | Prueba el asistente unos minutos | Agente |
| 4 | Día 0 | Automatización | Cotiza por usuario | ERP · WhatsApp |
| 5 | Días 1–5 | Vendedora | Seguimiento y cierre | Portal |
| | | | **Contrato y cobro** | |
| 6 | Al aceptar | Cliente | Firma y paga la instalación | Portal · Pasarela |
| 7 | Al pagar | Automatización | Factura electrónica DGI | Pagos y factura |
| | | | **Puesta en marcha** | |
| 8 | Al pagar | Automatización | Da de alta al negocio en el agente | Agente |
| 9 | Al pagar | Automatización | Prepara cuentas y licencias M365 | Conector M365 |
| 10 | Día +1 | Pablo | Aprueba las cuentas | Portal |
| 11 | Día +1 | Terceros | Microsoft activa las licencias | Microsoft 365 |
| 12 | Día +1 | Automatización | Envía accesos y número del asistente | Agente |
| | | | **Operación** | |
| 13 | Siempre | Automatización | Responde al equipo 24/7 | Agente |
| 14 | Al ocurrir | Pablo | Resuelve lo que el agente no puede | Portal |
| | | | **Cada mes** | |
| 15 | Cada mes | Automatización | Cobra, factura e informe mensual | Pagos · ERP |
| 16 | Si aplica | Pablo | Decide si hay atraso de más de 15 días | Portal |

### Internet Vijor

| # | Cuándo | Quién | Paso | App |
|---|---|---|---|---|
| | | | **Captación** | |
| 1 | Día 0 | Cliente | Escribe por WhatsApp o llena la web | Web · WhatsApp |
| 2 | Día 0 | Automatización | Registra y confirma que es negocio (RUC) | Agente WhatsApp |
| 3 | Día 0 | Cliente | Autodiagnóstico desde la caja con su celular | Autodiagnóstico |
| 4 | Día 0 | Automatización | Pide factibilidad a los carriers | Correo saliente |
| 5 | Días 1–3 | Terceros | Los carriers responden | Correo |
| 6 | Días 1–3 | Pablo | Elige carrier y aprueba el precio (≥35 %) | Portal |
| 7 | Días 1–3 | Automatización | Cotiza al cliente sin nombrar al carrier | Agente |
| 8 | Días 1–5 | Vendedora | Seguimiento y cierre | Portal |
| | | | **Contrato y cobro** | |
| 9 | Al aceptar | Cliente | Firma y paga la instalación | Portal · Pasarela |
| 10 | Al pagar | Automatización | Factura electrónica DGI | Pagos y factura |
| | | | **Instalación** | |
| 11 | Al pagar | Pablo | Verifica y envía el pedido al carrier | Correo saliente |
| 12 | Días +7 a +20 | Terceros | El carrier instala el enlace | — |
| 13 | Día +2 | Instalador | Recoge y prepara el gateway | App de campo · UniFi |
| 14 | Días +3 a +5 | Instalador | Instala, prueba y firma el acta | App de campo |
| 15 | Al instalar | Automatización | Activa el servicio y da la bienvenida | ERP · WhatsApp |
| | | | **Operación** | |
| 16 | Al ocurrir | Automatización | Detecta caídas y avisa | Monitor · Agente |
| 17 | Al ocurrir | Pablo | Verifica el reclamo ya armado y lo envía | Correo saliente |
| 18 | Cada mes | Pablo | Paga al carrier (el ERP concilia) | Portal |
| | | | **Cada mes** | |
| 19 | Cada mes | Automatización | Cobra, factura e informe mensual | Pagos · ERP |
| 20 | Si aplica | Pablo | Decide si hay atraso de más de 15 días | Portal |

### Internet empresarial

| # | Cuándo | Quién | Paso | App |
|---|---|---|---|---|
| | | | **Captación** | |
| 1 | Día 0 | Cliente | Pide internet dedicado con SLA | Web · WhatsApp |
| 2 | Día 0 | Automatización | Registra y pide datos técnicos | Agente |
| 3 | Día 0 | Automatización | Pide factibilidad a los carriers | Correo saliente |
| 4 | Días 1–5 | Terceros | Los carriers responden | Correo |
| 5 | Días 3–7 | Pablo | Diseña la solución y aprueba precio y SLA | Portal |
| 6 | Días 3–7 | Automatización | Envía la propuesta formal | ERP · Correo |
| 7 | Días 7–20 | Vendedora | Seguimiento y cierre | Portal |
| | | | **Contrato y cobro** | |
| 8 | Al aceptar | Cliente | Firma contrato con SLA | Portal |
| 9 | Al pagar | Automatización | Factura electrónica DGI | Pagos y factura |
| | | | **Instalación** | |
| 10 | Al firmar | Pablo | Verifica y envía el pedido al carrier | Correo saliente |
| 11 | Días +10 a +30 | Terceros | El carrier instala el enlace | — |
| 12 | Al pagar | Automatización | Pide cotización a Intcomex por correo | Correo saliente |
| 13 | Día +1 | Terceros | Intcomex envía la cotización | Correo |
| 14 | Día +1 | Pablo | Aprueba la orden de compra | Portal |
| 15 | Día +2 | Instalador | Recoge y prepara el gateway (equipo empresarial) | App de campo · UniFi |
| 16 | Días +3 a +5 | Instalador | Instala, prueba y firma el acta | App de campo |
| 17 | Al instalar | Automatización | Activa el servicio y da la bienvenida | ERP · WhatsApp |
| | | | **Operación** | |
| 18 | Siempre | Automatización | Monitorea y mide el SLA | Monitor |
| 19 | Al ocurrir | Pablo | Verifica el reclamo ya armado y lo envía | Correo saliente |
| 20 | Cada mes | Automatización | Informe de SLA del mes | ERP |
| | | | **Cada mes** | |
| 21 | Cada mes | Automatización | Cobra, factura e informe mensual | Pagos · ERP |
| 22 | Si aplica | Pablo | Decide si hay atraso de más de 15 días | Portal |

### Microsoft 365

| # | Cuándo | Quién | Paso | App |
|---|---|---|---|---|
| | | | **Venta** | |
| 1 | Día 0 | Cliente | Pide licencias por web o WhatsApp | Web · WhatsApp |
| 2 | Día 0 | Automatización | Cotiza con precios del catálogo | ERP · Agente |
| 3 | Al aceptar | Cliente | Acepta y paga | Portal · Pasarela |
| 4 | Al pagar | Automatización | Factura electrónica DGI | Pagos y factura |
| | | | **Activación** | |
| 5 | Al pagar | Automatización | Prepara el pedido en el Partner Center | Conector M365 |
| 6 | Mismo día | Pablo | Aprueba el pedido | Portal |
| 7 | Mismo día | Terceros | Microsoft activa las licencias | Microsoft 365 |
| 8 | Mismo día | Automatización | Envía accesos y guía de inicio | Correo · Agente |
| | | | **Durante el contrato** | |
| 9 | Cuando quiera | Cliente | Pide altas o bajas | Agente |
| 10 | Al pedir | Automatización | Ajusta el cobro y deja la acción lista | Conector M365 |
| 11 | Mismo día | Pablo | Aprueba el cambio | Portal |
| 12 | Anual | Automatización | Avisa la renovación 30 días antes | Agente · Correo |
| 13 | Cada mes | Automatización | Cobra y factura | Pagos y factura |

### Venta de equipos

| # | Cuándo | Quién | Paso | App |
|---|---|---|---|---|
| | | | **Venta** | |
| 1 | Día 0 | Cliente | Pide un equipo (modelo y cantidad) | Web · WhatsApp |
| 2 | Día 0 | Automatización | Registra y pide cotización a Intcomex | Correo saliente |
| 3 | Día +1 | Terceros | Intcomex responde precio y disponibilidad | Correo |
| 4 | Día +1 | Automatización | Arma la cotización con el margen | ERP · Agente |
| 5 | Días 1–5 | Vendedora | Seguimiento y cierre | Portal |
| | | | **Cobro y compra** | |
| 6 | Al aceptar | Cliente | Paga por adelantado | Pasarela |
| 7 | Al pagar | Automatización | Factura electrónica DGI | Pagos y factura |
| 8 | Al pagar | Pablo | Aprueba la orden de compra | Portal |
| 9 | Días +1 a +3 | Terceros | Intcomex confirma y prepara | Intcomex |
| | | | **Entrega** | |
| 10 | Días +2 a +5 | Instalador | Retira y entrega (instala si se pidió) | App de campo |
| 11 | Al entregar | Cliente | Firma la entrega | App de campo |
| 12 | Al vencer | Automatización | Registra la garantía y avisa su vencimiento | ERP |

## 6. Instancias

| Máquina | Tamaño | Qué corre | Exposición |
|---|---|---|---|
| VM 1 · Núcleo | Ampere 2 OCPU · 12 GB | ERP, PostgreSQL y puerta de API | Sin IP pública ni túnel. Solo recibe de la VM 2 por red privada, con mTLS. |
| VM 2 · Apps y conectores | Ampere 2 OCPU · 12 GB | Un contenedor por app: portal (clientes y campo), agente WhatsApp, monitor UniFi, conector M365, pagos y factura, correo saliente | Sin IP pública. Los webhooks de Meta y de la pasarela entran por Cloudflare Tunnel. |
| VM 3 · Micro AMD | 1/8 OCPU · 1 GB | Respaldos cifrados de PostgreSQL hacia R2 y tareas programadas | Sin entrada. |
| VM 4 · Micro AMD | 1/8 OCPU · 1 GB | Reserva: pruebas de cambios antes de producción | Sin entrada. |

| Dónde | Servicio | Uso |
|---|---|---|
| Cloudflare | DNS, WAF y Turnstile | Escudo de todo lo público y anti-bots en formularios. |
| Cloudflare | Workers y Pages | Web pública, app de autodiagnóstico (con su propia prueba de velocidad) y páginas del portal wifi. |
| Cloudflare | Tunnel | Conecta Oracle con Cloudflare sin abrir puertos ni IP públicas. |
| Cloudflare | Access (Zero Trust) | Entrada al ERP y al portal interno para Pablo, vendedora e instalador. Plan gratis para equipos de menos de 50 usuarios. |
| Cloudflare | R2 y Email Routing | Fotos de facturas, actas y PDF; las respuestas de Intcomex y carriers llegan a una dirección que las pasa al conector de correo. |
| Oracle | 4 VM y red privada | Ver la tabla de instancias. |
| Meta | WhatsApp Cloud API | Canal del agente. |
| Proveedor de IA | API de modelo | Cerebro del agente y lectura de facturas. |
| Ubiquiti | Nube UniFi | Estado de los gateways; lo lee el monitor de enlaces. |
| Microsoft | Partner Center | Cuentas y licencias de M365. |
| Pasarela y PAC | Cobros y factura DGI | Cobro con tarjeta o transferencia y factura electrónica. |
| Grafana Cloud | Registros y alertas | Registros centralizados con alertas a Pablo (plan gratis). |
| GitHub | Repositorios | Código y despliegues. |

## 7. API

| De → a | API | Para qué |
|---|---|---|
| Web → puerta de API | `POST /leads` | Registrar prospectos del formulario (firma HMAC, Turnstile y token que solo crea). |
| Web → puerta de API | `GET /catalogo` | Mostrar en la web los mismos precios del ERP. |
| Autodiagnóstico → puerta de API | `POST /diagnosticos` | Prueba de velocidad, foto de la factura y respuestas del negocio. |
| Agente WhatsApp → puerta de API | `GET /clientes/{telefono} · POST /citas · POST /tickets · GET /servicios/{cliente}/estado` | Reconocer al cliente, agendar, abrir tickets y responder «¿está caído mi internet?». |
| Monitor de enlaces → puerta de API | `POST /eventos/enlace` | Caídas, regresos y cambios al respaldo ya digeridos (nunca datos crudos de UniFi). |
| Conector M365 → puerta de API | `GET /m365/pendientes · POST /m365/resultado` | Tomar acciones aprobadas por Pablo y reportar el resultado. |
| Pasarela → Pagos y factura | `POST /webhooks/pagos` | Marcar pagos y cuotas. |
| Pagos y factura → PAC | `Emisión de factura` | Factura electrónica de la DGI. |
| Correo saliente → puerta de API | `GET /correos/pendientes · POST /correos/respuesta` | Enviar cotizaciones, reclamos y pedidos aprobados; registrar respuestas de Intcomex y carriers. |
| Portal → puerta de API | `Sesión del usuario con su rol` | Clientes, vendedora, instalador y Pablo; cada rol ve solo lo suyo. |
| ERP ↔ NetOps (futuro) | `Integración por API de NetOps` | NetOps es una herramienta externa y no forma parte del flujo. Se deja en el ERP un campo de identificador externo en sedes y equipos para conectarla después sin rehacer tablas. |

## 8. Ciberseguridad

- Un solo punto de entrada al núcleo: la puerta de API, con un token por app, permisos mínimos y mTLS.
- El ERP y la base de datos no tienen IP pública; solo se llega a ellos desde la puerta de API.
- Cada app corre en su propio contenedor y red; un conector comprometido no puede leer a los demás.
- Cloudflare Access con MFA para toda cuenta interna; los clientes entran al portal con su usuario y MFA.
- WAF y Turnstile delante de todo lo público; límites por IP real del visitante en los Workers.
- Secretos y llaves (Meta, UniFi, Microsoft, pasarela, PAC) en una bóveda, nunca en el código ni en archivos sueltos.
- Registros centralizados con alertas a Telegram: inicios de sesión, cambios de permisos y errores.
- Respaldos cifrados fuera de Oracle (R2) y una prueba de restauración al mes.
- Monitor externo que avisa a Pablo si cae la web, el portal o un conector.
- Correo con SPF, DKIM y DMARC para que no lo suplanten ni caiga en spam.

## 9. Costos

- Cloudflare, Oracle, Grafana, GitHub y monitor externo: US$0 en las capas gratuitas
- WhatsApp: Por mensaje de plantilla, según la tarifa vigente de Meta
- IA: Por uso (centavos por conversación)
- Pasarela: Porcentaje por cobro
- PAC: Tarifa del proveedor, por cotizar

Cuándo crecer:
- VM 1 por encima del 70 % de CPU o memoria de forma sostenida.
- Necesidad de una réplica de la base para no perder datos.
- Más de 50 personas internas en Cloudflare Access.
- Primer paso al crecer: mover PostgreSQL a una máquina paga pequeña.

## 10. Pendientes por verificar

- Probar con un UCG-Ultra real qué API da el estado del enlace y los cambios al respaldo: la de la nube UniFi (Site Manager) o la local de la consola.
- En una caída de luz el gateway también deja de reportar: el aviso debe decir «no recibimos señal de tu local», no «se cayó tu internet».
- El UCG-Ultra no trae wifi: el servicio de wifi con portal necesita un punto de acceso UniFi aparte. Confirmar si la instalación de US$125 lo cubre.
- Confirmar el envío de correo gratis de Oracle (una guía de terceros indica 100 al día) o usar un proveedor transaccional.
- Elegir y cotizar la pasarela y el PAC; confirmar con el contador el ITBMS por línea de servicio.
- Pasar la cuenta de Oracle a pago por uso con alerta de presupuesto en US$1, y conseguir capacidad Ampere en Querétaro.
- Confirmar con Intcomex el correo del vendedor para cotizaciones y el formato de sus respuestas.

## 11. Métricas de los 3 meses

- Por servicio: prospectos, autodiagnósticos completos, cotizaciones, cierres y tiempo entre cada paso.
- Autodiagnósticos que fallan y pasan a la vendedora.
- Días entre el pago y la activación.
- Caídas detectadas, reclamos enviados y tiempo de cierre del reclamo.
- Al final de los 3 meses: qué servicio vende, cuál no, y por qué.
