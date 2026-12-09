---
title: "Wi-Fi 6 para empresas: cuándo vale la pena cambiar"
heading: "Wi-Fi 6 en la empresa: cuándo vale la pena cambiar y cuándo no"
description: "Wi-Fi 6 en la empresa: qué resuelven OFDMA, MU-MIMO, BSS coloring y TWT, en qué casos no se nota nada, y qué hay que renovar además del punto de acceso."
updated: "2026-11-20"
source: "/wifi/wifi-6-cuando-vale-la-pena-cambiar"
faq:
  - q: "¿Wi-Fi 6 va a hacer más rápido mi internet?"
    a: "No. Son dos tramos distintos. La generación afecta al enlace entre el dispositivo y el equipo del techo; tu velocidad de navegación depende además del circuito contratado y de cuánta gente lo comparte. Si el circuito está saturado en hora pico, la mejora no llegará al usuario por más nuevo que sea el equipo."
  - q: "¿Necesito cambiar también las laptops?"
    a: "No para conectarte, sí para aprovechar. Un dispositivo antiguo se asocia sin problema a un equipo nuevo, pero se comunica con los mecanismos de su propia generación. El parque se renueva solo con el tiempo, y por eso instalar hoy tiene sentido aunque el beneficio completo llegue en dos o tres años."
  - q: "¿Puedo mezclar equipos de generaciones distintas?"
    a: "Sí, y es lo normal durante una migración. Conviven bajo un único identificador publicado con idéntica configuración de seguridad. Priorizamos la renovación en las zonas de densidad alta y dejamos los equipos anteriores en pasillos y áreas de paso, donde el reparto de aire no es el problema."
  - q: "¿Y el 6 GHz?"
    a: "Es una banda adicional con mucho espectro limpio y sin dispositivos antiguos compitiendo. El requisito es que el cliente la soporte, y ahí manda el parque instalado: hoy la mayoría de laptops y teléfonos de una oficina promedio no la usan. Lo tratamos como margen a futuro en proyectos nuevos, no como el motivo del cambio."
  - q: "¿Cuánto dura un punto de acceso antes de reemplazarlo?"
    a: "El hardware suele aguantar más que el soporte de firmware, y ese es el criterio que importa. Un equipo que ya no recibe actualizaciones es un problema de seguridad aunque encienda perfectamente. Revisamos ese estado en el inventario y te decimos qué está fuera de soporte antes de discutir generaciones."
---

Wi-Fi 6 no es «wifi más rápido». Es un conjunto de mecanismos para que muchos dispositivos compartan mejor el mismo aire. Si tu problema es congestión, se nota mucho. Si es cobertura, cableado o el enlace de salida, no se nota nada y habrás cambiado equipos por la razón equivocada.

## El número grande de la caja casi nunca es tu cuello de botella

La cifra que anuncia un punto de acceso es la suma teórica de todas sus radios, con el ancho de canal máximo, un cliente ideal a un metro y nadie más transmitiendo. Ningún escritorio se parece a eso. En la práctica, lo que la gente percibe como lentitud viene de otro sitio: una celda mal repartida, tres redes vecinas pisando el canal, un conmutador sin energía suficiente, o un circuito de internet que ya iba al tope. Cambiar el estándar sin saber cuál de esas cosas duele produce una factura y ninguna mejora perceptible.

## Las cuatro piezas de Wi-Fi 6, en lenguaje de operación

### OFDMA: repartir el canal entre varios a la vez

Antes, cada transmisión ocupaba el canal entero aunque llevara cuatro bytes de un sensor. Con acceso múltiple por división de frecuencia el canal se parte en unidades de recurso y varias conversaciones cortas viajan en la misma transmisión; un canal de 20 MHz llega a repartirse entre nueve destinos. Donde hay muchos dispositivos mandando poco, esto reduce la cola más que cualquier aumento de velocidad.

### MU-MIMO en las dos direcciones

Permite atender a varios clientes en paralelo usando distintas cadenas de antena, y a diferencia de la generación anterior también funciona en el sentido del cliente hacia el equipo. Ayuda cuando los dispositivos están separados espacialmente y transmiten mucho. Con tres personas en una sala pequeña, apenas cambia nada.

### Coloreado de BSS: distinguir tu ruido del ruido ajeno

Cada red marca sus tramas con un identificador corto. Un equipo que oye una transmisión con color distinto al suyo puede decidir que no le concierne y transmitir igual, en vez de callarse por precaución. En un edificio donde se oyen los vecinos, esto recupera tiempo de aire que hoy se pierde esperando conversaciones ajenas.

### Tiempo de despertar programado

El equipo y el dispositivo acuerdan cuándo va a estar despierto para transmitir. Sirve sobre todo para sensores, lectores y equipos a batería, que dejan de escuchar todo el tiempo y duran más. En una flota de laptops enchufadas no aporta nada perceptible.

## Los escenarios donde el cambio no se nota

Lo decimos antes de cotizar, porque es la parte que ningún catálogo escribe:

- **Pocos dispositivos por equipo.** Los mecanismos nuevos optimizan el reparto del aire. Con ocho personas en una planta, el aire ya sobraba y no hay nada que repartir mejor.
- **El cuello está en la salida a internet.** Si tu circuito va lleno, la conexión inalámbrica puede triplicar su capacidad sin que nadie note un cambio. Esa conversación pertenece a [la conexión a internet de la sede](/nuestros-servicios).
- **El parque de dispositivos es viejo.** Las mejoras exigen que el cliente hable el mismo idioma; una oficina con laptops de siete años seguirá conectándose como antes.
- **El cableado o el conmutador no dan.** Un equipo capaz de más velocidad conectado a una boca de un gigabit tiene su techo en el cable.

En cuatro de esos cinco casos el dinero rinde más en medición, cableado o enlace que en generación de radio.

## Los escenarios donde sí compensa

Y esta es la otra cara. Cambiamos generación sin dudarlo cuando se cumple alguna de estas condiciones:

- **Densidad alta y sostenida:** capacitación, atención al público, centros de contacto, aulas. Cuantos más dispositivos comparten un radio, más rinde el reparto en unidades de recurso.
- **Edificio compartido con muchas redes vecinas audibles.** El coloreado de tramas está pensado exactamente para eso.
- **Flota grande de equipos a batería:** lectores, sensores, tabletas de piso, donde el despertar programado alarga la jornada del dispositivo.
- **Renovación que ya tocaba.** Si los equipos actuales están fuera de soporte de firmware, el cambio se paga por seguridad y por poder activar WPA3 sin dejar a nadie fuera.

La forma de decidir no es leer una ficha: es mirar cuántos dispositivos activos hay por radio en tu hora pico y cuánta ocupación de aire marcan.

## Lo que hay que renovar alrededor del punto de acceso

Un cambio de generación rara vez es solo el equipo colgado del cielo raso. Esto es lo que revisamos para que no aparezca como sorpresa:

- **Presupuesto de energía del conmutador.** Los equipos de esta generación piden más que la alimentación por cable básica, y con todas las funciones activas piden todavía más. Un conmutador que alimenta bien ocho equipos antiguos puede quedarse corto con ocho nuevos.
- **Velocidad de la boca.** Si el equipo supera el gigabit en agregado, conectarlo a una boca de un gigabit desperdicia parte de lo pagado.
- **Plan de canales revisado.** Los mecanismos nuevos conviven mal con una configuración heredada de canales anchos y potencia máxima.
- **Inventario de clientes**, que convierte la decisión en aritmética en lugar de intuición.

La elección concreta sale de la medición, no del catálogo.

## Qué contiene el análisis de renovación

- Conteo de dispositivos activos por radio en la hora pico, medido en tu red
- Ocupación de aire y reintentos por equipo, con la banda desglosada
- Inventario de clientes por generación de wifi soportada
- Revisión del presupuesto de energía y de la velocidad de boca del conmutador
- Estado del cableado: categoría, longitudes y certificación disponible
- Plan de migración por etapas para no dejar sin red a la operación

## Antes de decidir, lee esto

- [el mapa de calor de tu planta](/wifi/site-survey-y-diseno-de-cobertura) convierte la decisión en aritmética.
- [aulas y salas repletas](/wifi/wifi-para-oficinas-y-salas-de-juntas) son donde la generación nueva rinde de verdad.
- [el estándar que traen los equipos recientes](/wifi/wifi-de-invitados-y-portal-cautivo) también cambia cómo se autentica a un visitante.
- [arreglar el traspaso al renovar](/wifi/roaming-y-wifi-en-varias-sucursales) aprovecha que ya vas a tocar los equipos.
- [lectores de mano en pasillos](/wifi/wifi-en-bodegas-patios-y-exteriores) sacan partido al despertar programado.
- [wifi gestionado por Vijor](/nuestros-servicios) trata la renovación como servicio y no como compra suelta.
- [nuestro índice de frentes](/guias) enumera todo lo que cubrimos.
