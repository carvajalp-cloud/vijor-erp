# Prompt para Claude Code: nueva página de inicio de vijornetworks.com (2027)

> Copia todo este archivo en Claude Code, dentro del proyecto `vijor-erp`.
> Pablo aprobó este diseño el 8 de diciembre de 2026. La meta es que la página real se vea **igual** a la referencia.

---

## 0. Reglas que no se negocian

1. **No hagas deploy a ningún servidor sin la confirmación de Pablo.** Trabaja en una rama nueva: `phase/10-web-2027`. No hagas merge a la rama principal.
2. Los secretos van solo en archivos `.env`, que nunca se suben a git.
3. **Nunca nombres a un proveedor de internet** en la página, en el código visible ni en los textos alternativos de las imágenes. Vijor tiene la **concesión ASEP N.º 500**, y el proveedor solo aparece en el contrato de cada cliente.
4. Respeta `CLAUDE.md`, en especial la sección *Phase 1 specifics (apps/web)*:
   - Todo texto público va en `apps/web/messages/es-PA.json` y se lee con `t`.
   - Toda **promesa** va detrás de su bandera con `IfFlag` / `flagOn` de `components/promise.tsx`. Nunca escribas una promesa directamente en el código. Si la bandera está apagada, el bloque no se muestra o muestra su texto alternativo.
   - Los precios salen de `catalogo` (`getAddons`, `getPlans`, `addonPrice`…), del lado del servidor y validados con Zod. **No escribas precios fijos en los componentes.** Usa los códigos del catálogo de la fase 9: `vigilado`, `respaldo`, `seguridad`, `asistente_365`, `wifi_resenas`, `internet_vijor` e `instalacion`. Si un código no existe todavía, créalo en el seed de `catalogo` siguiendo el despliegue de consumidor primero (D38).
5. Antes de cambiar cualquier componente compartido de `@vijor/ui`, revisa quién más lo usa. Si hace falta otra versión, crea una variante en vez de modificar el original.
6. No borres páginas que ya existen (`/internet`, `/soporte-ti`, `/agenda`, `/cotizacion/...`, `/firma/...`, etc.). Este trabajo cambia **la página de inicio** y agrega lo necesario para ella.

## 1. Material de referencia (léelo todo antes de escribir código)

Todo está en `docs/web-2027/` dentro de este repositorio:

| Archivo | Qué es |
|---|---|
| `captura-escritorio-1440.png` | Captura de página completa a 1440 px. **Es la referencia visual principal.** |
| `captura-celular-390.png` | Captura de página completa a 390 px (celular). |
| `diseno-referencia-estatica.html` | El diseño en HTML normal, con el rubro "Oficinas" seleccionado. Ábrelo con un servidor local desde `docs/web-2027/` para verlo. Los textos, colores, tamaños, espacios y SVG que contiene son los exactos. |
| `diseno-referencia.dc.html` | El mismo diseño en el formato del lienzo de diseño. Tiene la lógica del selector de rubros y los datos de los 8 rubros en el JSON `const data = [...]` dentro del `<script>`. |

Las imágenes y los videos están en `marketing-redes/web/`, en la raíz del repo:
- `hero.jpg`
- `svc-*.jpg` (6 servicios)
- `rub-*.jpg` (8 rubros)
- `poster-*.jpg`
- `video-cafe.mp4`, `video-comercios.mp4`, `video-oficinas.mp4`
- `logo-color.png`, `logo-white.png`

**Cópialos a `apps/web/public/img/`.** En la referencia ya se llaman con esas rutas: `/img/hero.jpg`, etc.

Pasos para ver la referencia:

```bash
cd docs/web-2027 && mkdir -p img && cp ../../marketing-redes/web/* img/ && python -m http.server 8765
# abre http://localhost:8765/diseno-referencia-estatica.html
```

Antes de correr comandos, verifica que tienes `python` o `node`. Pablo no tiene todo instalado. Si no hay `python`, usa `npx serve`.

## 2. Qué construir

Reemplaza `apps/web/src/app/page.tsx` con la nueva página de inicio. Sigue la referencia sección por sección y **en este orden**:

1. **Header**
   - Logo, enlaces de ancla (Cómo funciona, Servicios, Tu negocio, Precios, Contrato, Preguntas) y botón verde de WhatsApp.
   - En pantallas de menos de 768 px los enlaces se ocultan y el botón solo dice "WhatsApp".
   - El header actual (`components/header.tsx`) lo usan otras páginas. Crea una variante para el inicio o una prop; no cambies el header de las demás páginas.
2. **Portada**
   - Fondo con degradado morado→azul.
   - Etiqueta con un punto verde que parpadea. El parpadeo se apaga con `prefers-reduced-motion`.
   - H1: "Si tu internet se cae, nosotros reclamamos. Tú sigues cobrando."
   - Subtítulo, dos botones, precio US$25/mes, la línea "US$26.75 con ITBMS · menos de US$1 al día" y la línea "Sin cambiar de proveedor · garantía de 30 días".
   - Cinta amarilla del bono.
   - A la derecha: la foto `hero.jpg` en proporción 5:4, el aviso de WhatsApp en la esquina inferior derecha (sobresale un poco del borde) y debajo el "Panel de tu red" con la nota "Ejemplo ilustrativo".
3. **Franja de confianza**: Concesión ASEP N.º 500 · desde 2010 · Panamá, Panamá Oeste y Colón · reporte mensual.
4. **"¿Te suena?"**: 3 tarjetas de dolor sobre fondo durazno.
5. **Cómo funciona**: sección oscura con 4 pasos y flechas entre ellos (las flechas se ocultan en menos de 700 px) y 3 cifras: US$125, 0 y 1.
6. **Los 6 servicios**
   - Chips de navegación que bajan a cada servicio.
   - Un bloque por servicio, alternando la foto a izquierda y derecha. Cada bloque lleva la foto 4:3 con sombra, la ilustración SVG en una tarjeta que se superpone en la esquina inferior, número, etiqueta, título, texto, 4 pasos numerados, precio y el enlace "Quiero este servicio →".
   - Copia los SVG **tal cual** de la referencia. Pásalos a componentes React (`components/illustrations/*.tsx`) con `aria-hidden`.
7. **Selector de rubros**
   - 8 pastillas con `aria-pressed`. En menos de 600 px se deslizan de lado.
   - Un panel con: foto del rubro, nombre, titular, "para quién", "Lo que te pasa hoy" (✕), "Lo que hacemos" (✓) y un botón de WhatsApp con el mensaje del rubro.
   - Es un componente cliente (`"use client"`) pequeño. Los datos de los 8 rubros van en `es-PA.json`.
8. **Videos ("Míralo en acción")**
   - 3 `<video controls playsinline preload="none" poster=...>` en proporción 9:16, cada uno con un ancho máximo de 320 px.
9. **Precios**
   - 3 paquetes: Vigilado, Negocio seguro (destacado, "MÁS ELEGIDO") y Siempre abierto.
   - La nota "Cada mes / Una sola vez".
   - Las tarjetas "Primer año con Vigilado" y "¿Tienes 2 o más locales?".
   - El bloque oscuro del reporte mensual de ejemplo.
   - Los precios salen del catálogo. Negocio seguro = vigilado + seguridad + 8 × asistente_365 = US$116, y debe calcularse, no escribirse a mano.
10. **Contrato claro**: el recuadro verde de la garantía de 30 días y las 6 tarjetas de condiciones (ver la sección 4).
11. **Bono**: franja amarilla, "Tu primer mes es GRATIS", con fecha límite del 31/01/2027.
12. **Preguntas frecuentes**: 8 preguntas con `<details>`, en el orden de la referencia.
13. **Llamado final** y **pie de página**: logo blanco, concesión, RUC, contacto, Instagram y Facebook, y enlaces a `/terminos` y `/privacidad`.

### Fidelidad visual (lo que más le importa a Pablo)

- **Colores:**
  - azul `#2E5BFF`
  - morado `#30098B`
  - tinta `#14102B`
  - gris de texto `#55506F`
  - líneas `#E6E3F3`
  - fondo suave `#F6F5FC` / `#F3F5FF`
  - amarillo `#FFD84D`
  - verde de botón `#15803D` (no uses `#16A34A` como fondo de botón: no da el contraste)
- **Tipografía:** Poppins (600/700/800) para los títulos e Inter (400–800) para el texto, con `next/font/google`.
- **Tamaños:** H1 `clamp(36px, 8vw, 62px)`, H2 `clamp(30px, 6.5vw, 46px)`. Respeta los radios (20–32 px), las sombras y los espacios (secciones de 96 px arriba y abajo) de la referencia.
- **Tailwind:** usa Tailwind 4, que ya está en `apps/web`. Si un valor no existe en el tema, usa valores arbitrarios (`rounded-[28px]`, `text-[#55506F]`…) o agrégalo a los tokens.
- **Comparación visual obligatoria:** con Playwright, toma capturas de página completa a 1440 y a 390 px de tu versión y compáralas lado a lado con `captura-escritorio-1440.png` y `captura-celular-390.png`. Corrige cada diferencia visible: espacios, tamaños, colores, orden y saltos de línea. Guarda tus capturas en `docs/web-2027/resultado-*.png` y menciona en el informe qué diferencias quedan, si quedó alguna.

## 3. Enlaces de WhatsApp

Todos los botones abren `https://wa.me/50761124242?text=...` con un mensaje ya escrito, codificado con `encodeURIComponent`:
- **General:** "Hola, quiero Internet vigilado y el bono del primer mes gratis"
- **Por servicio:** "Hola, me interesa {servicio} para mi negocio"
- **Por rubro:** "Hola, tengo un negocio de {rubro en minúscula} y quiero saber cuánto pagaría"

Guarda los textos en `es-PA.json`. Mantén la captura de atribución que ya existe (`attribution-capture.tsx`), sin cambiarla.

## 4. Promesas y banderas

Cada promesa va detrás de una bandera. Usa las que ya existan y crea en `catalogo` las que falten:

| Bandera | Qué controla |
|---|---|
| `bono_primer_mes_2027` | Cinta del hero, franja del bono, textos "el primero va gratis". Se apaga sola después del 31/01/2027 23:59 (hora de Panamá). |
| `garantia_30_dias` | Recuadro verde, línea del hero, texto de la pregunta del contrato. |
| `instalacion_3_cuotas` | "o 3 cuotas de US$41.67 sin recargo" en cada lugar donde aparece. |
| `asistente_whatsapp_24_7` | Servicio 04, pregunta "¿Quién me responde…?", "Respuesta a cualquier hora". |
| `reporte_mensual_automatico` | Paso 4 de "Cómo funciona", cifra "1 reporte al mes", bloque del reporte. |

Si una bandera está apagada, muestra un texto alternativo neutro o no muestres el bloque. **Nunca dejes un espacio vacío.**

### Condiciones del contrato (sección "Contrato claro")

Estos son los textos aprobados por Pablo. Van en `es-PA.json`, y cada número sale del catálogo o de una constante con nombre:
- **Garantía de 30 días:** si en los primeros 30 días desde la instalación no te convence, cancelas sin penalidad: devuelves el equipo y no te cobramos nada más.
- **Plazo:** 12 meses desde la instalación. Al terminar, sigue mes a mes y puedes cancelar avisando con 30 días.
- **Pagos:** la mensualidad se paga por adelantado. Si un pago se atrasa más de 15 días, suspendemos el servicio hasta que te pongas al día.
- **Instalación:** US$125 + ITBMS, de contado o en 3 cuotas mensuales de US$41.67 sin recargo.
- **Si cancelas antes de los 12 meses:** pagas las mensualidades que falten hasta completar el año, las cuotas de instalación pendientes y el mes que te regalamos con el bono.
- **Si te mudas o cierras:** si te mudas y hay cobertura, trasladamos el servicio con una nueva instalación de US$125. Si no hay cobertura o cierras el negocio, aplica la cancelación anticipada.
- **El equipo:** es de Vijor y te lo prestamos mientras dure el servicio. Al terminar lo devuelves; si no se devuelve o llega dañado, cuesta US$130.

**Importante:** estas condiciones tienen que coincidir con la plantilla del contrato que sirve `ventas`. Revisa `CONTRACT_TEMPLATE_VERSION` y `signingDeclarations`. Si la plantilla no las tiene, **no cambies la plantilla**: anótalo en el informe como pendiente.

Según `CLAUDE.md`, todo texto legal queda marcado "pendiente revisión de abogado" hasta que el abogado lo apruebe. En la página no se muestra esa marca, pero déjala anotada en el informe. Pablo debe pedir esa revisión antes de publicar, porque la ley de protección al consumidor y las normas de la ASEP pueden limitar las penalidades.

## 5. SEO, accesibilidad y rendimiento

- **Metadatos** con `pageMetadata`:
  - título: "Internet vigilado y red protegida para pymes en Panamá | Vijor Networks"
  - descripción: "Vigilamos tu internet, reclamamos a tu proveedor y te avisamos por WhatsApp. Desde US$25/mes, sin cambiar de proveedor. Panamá, Panamá Oeste y Colón."
- **JSON-LD:** `LocalBusiness` con teléfono, dirección (San Francisco, Ciudad de Panamá) y área de servicio. Agrega también `FAQPage` con las 8 preguntas.
- **Imágenes:**
  - Usa `next/image` con `sizes` correctos.
  - Solo la foto del hero lleva `priority`.
  - Los textos alternativos están en español y describen la escena sin nombrar marcas.
- **Videos:** `preload="none"`. Si pesan más de 6 MB, recomprímelos con ffmpeg (H.264, CRF 28, `-preset veryfast`, `-movflags +faststart`) solo si ffmpeg está instalado. Si no está, deja los originales y anótalo en el informe.
- **Accesibilidad:**
  - contraste AA en todo el texto
  - áreas táctiles de 44 px o más
  - `aria-pressed` en las pastillas de rubro
  - `aria-hidden` en los SVG decorativos
  - un solo H1
- **Lighthouse** (`pnpm lighthouse`): móvil ≥ 90 en Performance, Accessibility, Best Practices y SEO. Si no llega, explica por qué.

## 6. Pruebas

- **Unitarias:**
  - el cálculo de Negocio seguro (116) desde el catálogo
  - el ITBMS (25 → 26.75)
  - la cuota de instalación (125 / 3 → 41.67)
  - la codificación de los mensajes de WhatsApp
- **e2e con Playwright (`apps/web/e2e/home.spec.ts`):**
  - Aparecen las 13 secciones en orden.
  - El selector cambia el panel al tocar cada uno de los 8 rubros.
  - Cada enlace de WhatsApp lleva `?text=`.
  - Con `garantia_30_dias` apagada no aparece la garantía. Haz la misma prueba con cada una de las 5 banderas.
  - **Ningún texto de la página contiene nombres de proveedores de internet.** Haz una lista de palabras prohibidas en la prueba con los nombres comerciales de los operadores de Panamá. La lista vive solo en el archivo de prueba, nunca en la página.
- Corre `pnpm typecheck`, `pnpm lint`, `pnpm test` y `pnpm test:e2e` de `apps/web`. Todo debe pasar.

## 7. Entrega

1. Haz commits pequeños y claros en `phase/10-web-2027`, **sin push** si Pablo no lo pide.
2. Escribe `docs/reports/phase-10-web-2027.md` con:
   - qué hiciste y qué archivos cambiaste
   - las banderas creadas
   - las capturas antes/después y las diferencias visuales que queden
   - los resultados de las pruebas y de Lighthouse
   - los pendientes para Pablo (revisión legal y coincidencia con la plantilla del contrato)
3. Termina con un resumen corto y la pregunta: **"¿Quieres que lo despliegue?"**. No hagas deploy hasta recibir un sí explícito.
