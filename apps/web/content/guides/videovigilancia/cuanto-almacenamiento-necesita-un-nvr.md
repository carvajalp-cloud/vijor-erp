---
title: "Cuánto almacenamiento necesita un NVR: fórmula y ejemplos"
heading: "Cuánto almacenamiento necesita un NVR: la cuenta completa"
description: "La fórmula para dimensionar el disco de un NVR: bitrate por cámara, días de retención, H.264 frente a H.265 y tres ejemplos resueltos en terabytes reales."
updated: "2026-11-20"
source: "/videovigilancia/cuanto-almacenamiento-necesita-un-nvr"
faq:
  - q: "¿Cuántos días debo guardar?"
    a: "Treinta días es el piso habitual. Si el video puede acabar en un reclamo, sube a 60 o 90: la gente reclama semanas después del hecho y el ajustador pide la grabación más tarde todavía."
  - q: "¿Qué pasa cuando el disco se llena?"
    a: "El grabador sobrescribe lo más antiguo y no avisa. Verificar la fecha del video más viejo es el único dato que confirma la retención real."
  - q: "¿Puedo usar un disco de computadora normal?"
    a: "No conviene. Un grabador escribe sin parar y varias unidades vibran en el mismo chasis; un disco de escritorio falla mucho antes en ese uso."
  - q: "¿Un arreglo redundante me sirve de respaldo?"
    a: "No. Cubre la falla de un disco y nada más. La evidencia que importa se exporta y se guarda fuera del equipo."
  - q: "¿Bajar los cuadros por segundo ahorra mucho?"
    a: "Bastante. De 30 a 15 cuadros el flujo cae casi a la mitad y en la mayoría de las escenas no se nota. Por debajo de 8 pierdes instantes cortos."
  - q: "¿Y si grabo en la nube?"
    a: "La cuenta cambia de disco a subida. Ocho cámaras a 2 Mbps piden 16 Mbps sostenidos, algo que un enlace asimétrico no da."
---

El disco de un grabador no se elige por costumbre ni por lo que traía el kit. Sale de cuatro números: el bitrate de cada cámara, las horas que graba al día, la cantidad de cámaras y los días que quieres poder mirar hacia atrás. Aquí está la fórmula, con ejemplos resueltos.

## Cuando lo necesitas, ya se sobrescribió

Un grabador lleno no avisa: borra lo más viejo y sigue trabajando. La pantalla se ve igual, las cámaras siguen en línea y el sistema no reporta nada. El día que alguien pide el video del mes pasado se descubre que la retención real eran once días, no treinta. Nadie mintió: el disco se compró antes de hacer la cuenta.

## La fórmula, y de dónde sale el 10.8

Un flujo de **1 Mbps** grabando un día entero deposita 10.8 GB. Sale de multiplicar 1 Mbit/s por 86 400 segundos y dividir entre 8 para pasar de bits a bytes. Con eso, lo demás es multiplicar:

**Almacenamiento (GB) = bitrate total (Mbps) × 10.8 × días de retención**

El bitrate total es la suma del de cada cámara. Si grabas menos de 24 horas, escala el 10.8 por la fracción de día: doce horas son 5.4.

Eso explica por qué el número de cámaras pesa menos de lo que la gente cree. Ocho a 2 Mbps consumen lo mismo que cuatro a 4 Mbps. Lo que dispara el disco es la resolución, los cuadros por segundo y el códec.

## Bitrate de referencia por resolución

El bitrate es el dato que casi nadie tiene a mano. Como punto de partida, con **H.264 a 30 cuadros por segundo**:

- 1 megapíxel (720p): unos 2 Mbps
- 2 megapíxeles (1080p): unos 4 Mbps
- 4 megapíxeles: unos 8 Mbps
- 8 megapíxeles (4K): unos 16 Mbps

Dos ajustes previos a comprar disco:

- **Cuadros por segundo.** Bajar de 30 a 15 recorta el flujo casi a la mitad y no cambia nada en un pasillo o una caja.
- **Escena.** Una bodega quieta comprime muy bien; un estacionamiento con lluvia y árboles moviéndose sube el bitrate real muy por encima de la tabla.

## H.264 frente a H.265: la mitad del disco

**H.265 entrega la misma calidad de imagen con entre 30% y 50% menos bitrate que H.264.** Es la decisión que más terabytes ahorra, y no cuesta dinero: viene en el equipo.

Lo que hay que verificar antes de darlo por hecho:

- Que el grabador decodifique H.265 en todos los canales, no solo en algunos.
- Que los clientes con los que vas a ver el video lo soporten. Una computadora vieja puede quedarse en negro con un flujo que el grabador guarda sin problema.
- Que quien reciba una exportación pueda abrirla.

## Grabación continua, por evento o por detección

- **Continua.** Graba siempre. Es lo previsible, y lo que una investigación agradece porque no hay huecos que explicar.
- **Por evento.** Solo graba cuando algo dispara la detección, con búfer previo y posterior — de 5 a 10 segundos a cada lado, para no cortar el momento útil.
- **Por detección de objeto.** Distingue persona o vehículo del resto del movimiento y reduce muchísimo los disparos falsos.

El ahorro depende del **ciclo de trabajo**, no del modo. Una bodega cerrada de noche graba el 5% del tiempo y ahorra muchísimo. La puerta de un local con clientes se dispara el 80% del tiempo y, sumando búferes, casi no ahorra.

## Tres ejemplos resueltos

**Oficina, 8 cámaras de 1080p, H.265 a 15 cuadros, continua, 30 días.** Unos 2 Mbps por cámara: 8 × 2 × 10.8 × 30 = **5 184 GB ≈ 5.2 TB**. Con margen, dos discos de 4 TB.

**Local comercial, 16 cámaras de 4 megapíxeles, H.265, continua, 30 días.** Unos 4 Mbps por cámara: 16 × 4 × 10.8 × 30 = **20 736 GB ≈ 20.7 TB**.

**El mismo local, pero en H.264.** El bitrate sube a unos 8 Mbps y la cuenta da **41.5 TB**: el doble de disco por no cambiar un ajuste que ya estaba en el equipo.

Y el caso que más aparece cuando entra una póliza de por medio: **el primer ejemplo a 90 días** pasa de 5.2 a **15.5 TB**. Triplicar la retención triplica el disco, exactamente.

## Discos, arreglo y el margen que siempre falta

Entre el número que da la fórmula y lo que compras hay tres descuentos:

- **Capacidad útil.** Un disco de 4 TB queda en unos 3.6 TB tras formatear.
- **Margen de operación.** Deja 10% a 15% libre; un volumen al tope hace que el grabador pierda cuadros.
- **Paridad.** En un arreglo con redundancia, un disco entero se va en paridad. Cuatro unidades de 8 TB no son 32 TB útiles.

## Cómo lo dimensionamos nosotros

### Medimos el bitrate real

Cuando ya hay cámaras, leemos el flujo real de cada una durante un día completo en lugar de confiar en la tabla del fabricante.

### Fijamos la retención por escrito

Los días salen de tu operación y de lo que pida tu póliza o tu auditoría, no de lo que quepa en el disco que ya está comprado.

### Calculamos con capacidad útil

Descontamos formato, paridad y margen de operación antes de decir cuántos discos hacen falta.

### Verificamos la retención lograda

A las pocas semanas comparamos la fecha del video más antiguo contra los días prometidos. Si no cuadra, se ajusta.

## Relacionado

- [Cámaras IP para empresas](/videovigilancia/camaras-ip-para-empresas): la resolución que necesita cada punto, y por qué eso decide el bitrate.
- [Cámaras para cumplir con la póliza](/videovigilancia/camaras-para-cumplir-con-la-poliza): cuántos días te van a pedir y en qué formato.
- [Videovigilancia en varias sucursales](/videovigilancia/videovigilancia-en-varias-sucursales): por qué cada sede guarda su propio material.
- [Instalación y mantenimiento de cámaras](/videovigilancia/instalacion-y-mantenimiento-de-camaras): cómo se vigila la salud de los discos.
- Si el disco ya se llenó sin avisar, mira [las cámaras no están grabando](/problemas/las-camaras-no-estan-grabando).
- El mapa completo está en [soluciones](/guias).
