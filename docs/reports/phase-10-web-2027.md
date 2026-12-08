# Fase 10 — Nueva página de inicio de vijornetworks.com (2027)

Rama `phase/10-web-2027` (parte de `phase/9-servicios-2027`, a946994), worktree `/data/projects/vijor-wt/web-2027` en 20.1.179.127. **Sin push y sin deploy.** Diseño aprobado por Pablo el 8-12-2026 (`docs/web-2027/`).

## 1. Qué se hizo

La portada (`/`) se reemplazó por el diseño aprobado, sección por sección y en su orden: header, portada, franja de confianza, «¿Te suena?», cómo funciona, los 6 servicios, selector de rubros, videos, precios, contrato claro, bono, preguntas frecuentes, llamado final y pie. Las demás páginas no cambian.

| Archivo | Qué es |
|---|---|
| `apps/web/src/app/page.tsx` | Página nueva. Lee precios (`getServices`) y las 5 banderas (`flagOn`); Poppins y Inter con `next/font`; metadatos, JSON-LD `LocalBusiness` y `FAQPage`. |
| `apps/web/src/components/home/*` | `home-top` (header, portada, confianza, dolores, cómo funciona), `home-services`, `home-bottom` (rubros, videos, precios, contrato, bono, preguntas, cierre, pie), `rubro-selector` (único componente cliente), `home-ui`. |
| `apps/web/src/components/illustrations/*` | Las 6 ilustraciones y los 8 iconos de rubro, **convertidos automáticamente** desde el HTML de referencia (geometría idéntica, `aria-hidden`). |
| `apps/web/src/components/site-chrome.tsx` + `layout.tsx` | `NotOnHome`: el header, el pie y el botón flotante de siempre se ocultan solo en `/` (la portada trae los suyos). `components/header.tsx` no se tocó. |
| `apps/web/src/lib/home.ts` (+ `home.test.ts`) | Dinero en centavos enteros, ITBMS, cuotas, Negocio seguro, primer año, enlaces de WhatsApp, fecha del bono y las constantes con nombre del contrato. |
| `apps/web/src/lib/catalogo.ts` | `getServices()` lee `GET /services` (fase 9) validado con Zod. |
| `apps/web/src/lib/flag-overrides.ts` | Cookie `vijor_test_flags` para las pruebas, **solo con `ENV_NAME=dev|test`**. En producción no se lee nunca y la página sigue siendo estática. |
| `apps/web/messages/es-PA.json` | Bloque nuevo `home2027`, con todo el texto, los 8 rubros, los textos alternativos y los textos de respaldo de cada bandera. Solo se agregó; nada existente cambió. |
| `apps/web/src/app/globals.css` | Punto «en línea» que parpadea (se apaga con `prefers-reduced-motion`) y `box-sizing: content-box` **solo dentro de la portada** (ver §4). |
| `apps/web/public/img/*` | Fotos, posters, videos y logos de `marketing-redes/web/`. |
| `apps/web/e2e/home.spec.ts` | Prueba e2e nueva (11 pruebas). |
| `services/catalogo/src/seed.ts` | 3 banderas nuevas (ver §2). |

Precios: ningún precio está escrito a mano. US$25, 20, 35, 7, 39 y 125 salen de `GET /services` (`vigilado`, `respaldo`, `seguridad`, `asistente_365`, `wifi_resenas`, `instalacion`). Negocio seguro (US$116) = vigilado + seguridad + 8 × asistente_365, calculado. ITBMS (US$26.75) sale de la tasa del catálogo. La cuota (US$41.67), el primer año (US$400) y los 2 locales (US$50) también se calculan. Si el catálogo no responde, se ocultan los precios o aparece «Pregúntanos el precio por WhatsApp»; nunca queda un hueco. `internet_vijor` muestra «Cotízalo».

WhatsApp: cada botón abre `wa.me/50761124242?text=…` con `encodeURIComponent`: el mensaje general (sin la parte del bono si el bono está apagado), «Hola, me interesa {servicio}…» y «Hola, tengo un negocio de {rubro}…». La captura de atribución sigue igual.

## 2. Banderas

| Bandera | Estado | Módulo | Qué controla |
|---|---|---|---|
| `bono_primer_mes_2027` | **nueva**, OFF | ventas | Cinta del hero, franja del bono, «el primero va gratis», «el mes que te regalamos», texto del WhatsApp general. Además se apaga sola después del 31/01/2027 23:59 (Panamá) (`BONO_ENDS_AT`; la página se regenera cada 5 min). |
| `garantia_30_dias` | **nueva**, OFF | ventas | Recuadro verde, línea del hero, enlace de la nota de precios, respuesta del contrato y frase del bono. |
| `instalacion_3_cuotas` | **nueva**, OFF | facturacion | «o 3 cuotas de US$41.67» en cómo funciona, la nota, el primer año, el contrato y la pregunta de la instalación. |
| `asistente_whatsapp_24_7` | ya existía (fase 9), OFF | ventas | Servicio 04 (si está apagada se muestra «Microsoft 365 administrado»), subtítulo del hero, pregunta «¿Quién me responde…?», viñeta de Negocio seguro y soluciones de los rubros. |
| `reporte_mensual_automatico` | ya existía (fase 9), OFF | ventas | Paso 4, cifra «1 reporte al mes», bloque del reporte, viñeta de Vigilado, franja de confianza, pasos de los servicios 01 y 03, pregunta 1 y tarjeta de 2 locales. |

Cada bandera apagada muestra un texto neutro o quita el bloque, sin dejar huecos (la e2e lo verifica). **Hoy las 5 están OFF en producción**, así que la portada publicada no mostraría bono, garantía, cuotas, asistente 24/7 ni reporte hasta que se enciendan con `PUT /api/v1/flags/:key`. Las 3 nuevas se crean al correr el seed de catalogo (consumidor primero, D38: catalogo y su seed antes que web).

## 3. Pendientes para Pablo (antes de publicar)

1. **Revisión de abogado.** Todo el texto legal de «Contrato claro» queda marcado internamente como *pendiente revisión de abogado* (en la página no se muestra). La ley de protección al consumidor (Ley 45 de 2007) y las normas de la ASEP pueden limitar las penalidades por cancelación anticipada.
2. **La plantilla del contrato NO coincide con la página.** La plantilla de servicios 2027 que sirve `ventas` es `2027-01-A4` (`SERVICES_TEMPLATE_VERSION`; la general sigue en `CONTRACT_TEMPLATE_VERSION = "2026-11-A3"`). No la cambié. Diferencias:

| Condición de la página | Plantilla A4 hoy |
|---|---|
| Garantía de 30 días | No existe en A4. |
| Plazo de 12 meses **desde la instalación**, luego **mes a mes** con aviso de 30 días | 12 meses **desde la firma**; se **renueva por períodos iguales** (aviso 60 días antes). |
| Si cancelas antes: **mensualidades que falten + cuotas pendientes + mes del bono** | **Cargo único de US$150 + ITBMS** (`EARLY_CANCELLATION_FEE`) y devolver el equipo. |
| Instalación de US$125 en 3 cuotas sin recargo | El pago único (NRC) se paga una sola vez; no hay cuotas. |
| Traslado por mudanza con nueva instalación de US$125 | No existe. |
| Equipo no devuelto o dañado: US$130 | Comodato: «responde por su pérdida o daño», sin monto. |
| Mora de más de 15 días → suspensión | Igual (15 días), y A4 añade un aviso previo de 48 h. |
| Bono: primer mes gratis | No existe. |

   Por eso `bono_primer_mes_2027`, `garantia_30_dias` e `instalacion_3_cuotas` deben quedar **apagadas** hasta que la plantilla (con una versión nueva) y facturación las cumplan. La regla de cancelación hay que decidirla: la página y la plantilla dicen cosas distintas.
3. **`asistente_whatsapp_24_7` y `reporte_mensual_automatico`** dependen de controles reales; se encienden cuando existan.
4. Videos: recomprimidos con ffmpeg en un contenedor temporal (H.264, CRF 28, `-preset veryfast`, `-movflags +faststart`, sin audio): de 10.5, 10.0 y 7.9 MB a 2.9, 2.5 y 2.0 MB. Siguen con `preload="none"`.

## 4. Fidelidad visual

Capturas de página completa (Playwright, con las 5 banderas encendidas como en la referencia):

- Referencia: `docs/web-2027/captura-escritorio-1440.png`, `captura-celular-390.png`
- Resultado: `docs/web-2027/resultado-escritorio-1440.png`, `resultado-celular-390.png`
- Antes (portada actual en producción): `docs/web-2027/antes-escritorio-1440.png`, `antes-celular-390.png`

Altura de cada sección, en píxeles: la referencia (HTML estático renderizado en el mismo Chromium) frente al resultado.

| Sección | 1440 ref / nuevo | 390 ref / nuevo |
|---|---|---|
| header, portada, confianza, dolores | 79/79 · 873/873 · 64/64 · 665/665 | 79/79 · 1456/1455 · 169/169 · 1214/1214 |
| cómo funciona | 944 / 921 (−23) | 1582 / 1582 |
| servicios | 3665 / 3665 | 6836 / 6744 (−92) |
| rubros · videos | 1113/1113 · 981/981 | 1746/1746 · 2362/2362 |
| precios · contrato · bono | 1343/1343 · 963/963 · 377/377 | 2893/2855 (−38) · 1771/1771 · 555/553 |
| preguntas · cierre · pie | 885/885 · 373/373 · 247/243 | 1026/1026 · 412/412 · 563/560 |

Correcciones que llevaron a esto:
- La referencia es CSS sin reinicio de `box-sizing` (todo en `content-box`), mientras que Tailwind usa `border-box`. Se replicó solo dentro de la portada.
- `line-height: normal` como en la referencia.
- H2 del bono y del cierre a 46 px (la clase `.h2` de la referencia manda).
- Pastillas de rubro en `border-box`, como hace el navegador con los botones.
- Relleno fijo de 44 px en el reporte y el bono.

**Diferencias que quedan:**
- El texto de 15,5 px de los pasos numerados y el de las tarjetas de «Cómo funciona» se dibujan un poco más angostos con la Inter autoalojada, así que algunas líneas cortan una palabra después. Esto explica el −92 px en servicios (celular) y el −23 px en cómo funciona. Colores, tamaños, orden y espacios son los de la referencia.
- La flecha «→» de los botones se ve con el glifo de Inter (en la captura de referencia sale otro trazo).
- Las capturas entregadas por Pablo salieron de otra máquina (fuentes y alturas difieren ~50 px de la referencia renderizada aquí). La comparación numérica usa la referencia renderizada en el servidor.
- A propósito: el resumen de cada pregunta tiene ahora 62 px de alto tocable (antes, 22 px), sin cambiar el alto visual. Los enlaces del pie tienen 44 px tocables con margen negativo.

## 5. Pruebas

| Prueba | Resultado |
|---|---|
| `pnpm --filter @vijor/web typecheck` | OK |
| `pnpm --filter @vijor/web lint` | OK |
| `pnpm --filter @vijor/web test` (Vitest) | 50/50 (13 nuevas: Negocio seguro 116 y cambio de precio, ITBMS 25 → 26.75, cuota 125/3 → 41.67, primer año 400/425, WhatsApp con `encodeURIComponent`, fecha del bono, cookie de pruebas) |
| `e2e/home.spec.ts` (Playwright 1.52, contenedor oficial, Pixel 7) | 11/11: 13 secciones en orden y un solo H1; precios del catálogo; los 8 rubros cambian el panel y su WhatsApp; todo `wa.me` lleva `?text=`; las 5 banderas encendidas y cada una apagada por separado (desaparece su promesa, las demás siguen, nada vacío); ningún nombre de operador (la lista de palabras prohibidas vive solo en la prueba). |
| `pnpm test:e2e` completo de apps/web | **No corrido.** Las otras specs (agenda, formularios, contrato, pagos) escriben en ventas/mesa/facturacion, y el único ambiente es producción (sin stack de pruebas). |

La e2e corrió contra `next start` con `ENV_NAME=test`, en el puerto 3190 del servidor, leyendo el catálogo de producción (solo `GET` públicos).

## 6. Lighthouse (móvil, `lighthouse@12`, en el servidor, compilación de producción)

| Página | Rendimiento | Accesibilidad | Buenas prácticas | SEO |
|---|---|---|---|---|
| Portada nueva | 73 / 77 (dos corridas) | 100 | 96 | 100 |
| Portada actual (misma máquina y momento) | 84 | 100 | 76 | 100 |

**Rendimiento no llega a 90.** Por qué:
- El servidor de 2 CPU atiende producción (carga ≈ 3). Con lo mismo, la medición varió de 52 a 77 entre corridas.
- El LCP es el H1, y el 89 % de su tiempo es «render delay»: espera a las fuentes (Poppins 600/700/800 + Inter + la Bricolage que el layout común precarga para el resto del sitio).
- La página es 2,5 veces más larga que la actual (213 KB de HTML frente a 87 KB).

Lo que ya se hizo:
- Inter variable (un archivo en vez de cinco), que llevó Rendimiento de 52–69 a 73–77.
- Posters de los videos por el optimizador (WebP/AVIF).
- `priority` solo en la foto del hero y `sizes` en todas las imágenes.
- Videos con `preload="none"`.

Siguiente paso si hace falta: medir con PageSpeed Insights ya publicada, y quitar la precarga de Bricolage en la portada (eso toca el layout común, así que se dejó para decisión de Pablo).

## 7. Commits

En `phase/10-web-2027` (sin push): seed de banderas en catalogo → servicios del catálogo, helpers y cookie de pruebas → portada → e2e → referencias, capturas e informe.

## Contrato y facturación según la página (plantilla 2027-01-A5)

Pablo aprobó los textos de la página; el contrato y la facturación ahora los siguen. Las propuestas nuevas llevan `services.conditions` en el snapshot y se firman con la plantilla **2027-01-A5**. Las que ya existían siguen con A4 (en producción no había ninguna).

| Condición de la página | Contrato A5 | Facturación |
|---|---|---|
| Garantía de 30 días | Cláusula «Garantía de 30 días» | La salida en garantía no cobra cancelación ni cuotas pendientes |
| 12 meses desde la instalación, luego mes a mes con aviso de 30 días | Cláusula «Plazo» | Pasados los 12 meses no se cobra nada al salir |
| Instalación de contado o en 3 cuotas sin recargo | «Precio y forma de pago» | Una cuota en cada una de las 3 primeras facturas (por defecto 3; la API de ventas acepta `nrcInstallments: 1`) |
| Bono: primer mes gratis (cotizado antes del 1-2-2027) | «Precio y forma de pago» | Un mes exacto de descuento; si el servicio empieza a mitad de mes, se reparte entre dos facturas |
| Cancelar antes de los 12 meses | Mensualidades que faltan + cuotas pendientes + mes del bono | Se cobra eso en la factura de cierre (prorrateado por días); desaparece el cargo fijo de US$150 |
| Mudanza: nueva instalación | «Mudanza» (precio de instalación de la cotización) | Se cobra a mano (otros productos) |
| Equipo no devuelto: US$130 | «Equipo en comodato» | Se cobra a mano |

El texto legal sigue marcado como «pendiente revisión de abogado».

Pendiente: el ERP todavía no tiene selector de «de contado / 3 cuotas», así que hoy toda propuesta sale en 3 cuotas. Pruebas unitarias: ventas 162, facturación 303. Las de integración no se corrieron porque no hay stack de desarrollo, y no se corren contra producción.
