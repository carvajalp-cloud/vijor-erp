---
title: "Wifi para bodegas, patios y exteriores"
heading: "Wifi en bodegas, patios y exteriores que aguanta el clima y el metal"
description: "Wifi en bodega y exteriores: estanterías metálicas, lectores de código, patios y clima tropical. Grado de protección, puesta a tierra y límites de distancia."
updated: "2026-11-20"
source: "/wifi/wifi-en-bodegas-patios-y-exteriores"
faq:
  - q: "¿Por qué el lector de inventario pierde conexión y el celular no?"
    a: "Porque no son comparables. El lector tiene una antena pequeña, transmite con poca potencia y muchas veces trabaja solo en 2.4 GHz, la banda más congestionada. Aunque el celular marque señal excelente en el mismo pasillo, el lector puede estar bajo el umbral. El diseño se hace midiendo con el peor cliente que va a usarse."
  - q: "¿Cuántos puntos de acceso necesita una bodega?"
    a: "Mucho menos de lo que la gente teme si los pasillos son largos y despejados, y bastante más si hay estanterías cargadas de metal. Lo que manda es la geometría y el contenido, no la superficie. Por eso medimos con la nave en su estado normal de ocupación antes de dar una cantidad."
  - q: "¿Se puede cubrir el patio desde un equipo montado dentro de la nave?"
    a: "Rara vez sale bien. La pared o el portón metálico atenúan lo suficiente como para dejar el patio en el límite, y el resultado son cortes intermitentes cuando pasa un vehículo. Lo correcto es un equipo exterior propio, con su grado de protección, su puesta a tierra y su protector de sobretensión."
  - q: "¿Aguantan los equipos exteriores la lluvia y las tormentas?"
    a: "Aguantan si la instalación es la correcta. El equipo con grado de protección adecuado resiste el agua; lo que falla es el sellado del conector, el cable de interior tendido a la intemperie o la falta de protección contra sobretensión. Los tres son detalles baratos comparados con reponer el conmutador tras una descarga."
  - q: "¿Qué hago si el punto a cubrir está a 200 metros del rack?"
    a: "No se estira el cable. Se lleva fibra hasta un gabinete intermedio con su propio conmutador, o se monta un enlace punto a punto con antenas dirigidas si hay línea de vista despejada. Pasarse del límite normado produce enlaces que negocian a menos velocidad, se caen bajo lluvia o dejan de alimentar el equipo."
---

Un almacén con estanterías de acero de siete metros y un patio de maniobras bajo lluvia tropical no se resuelven con el criterio de una oficina. Cambian la propagación, los dispositivos que se conectan, el grado de protección del equipo y la forma de alimentarlo.

## El inventario se cae justo donde hay carga

El patrón se repite en todas las bodegas que revisamos: el sistema funciona con los pasillos vacíos y empieza a fallar cuando el almacén está lleno. La razón es que el inventario forma parte de la instalación. Una estantería cargada de cajas absorbe; una cargada de tambores metálicos refleja y crea rebotes desfasados; una nevera industrial es una pared que no aparece en ningún plano. Como la ocupación cambia por temporada, un diseño hecho en enero deja de servir en noviembre. Y el dispositivo que sufre no es la laptop del supervisor, sino el lector de mano del operario.

## La bodega no es una oficina con techo alto

Cuatro diferencias cambian todo el diseño:

- **La señal viaja por los pasillos, no a través de las estanterías.** El montaje sigue la geometría de los corredores, con equipos orientados a lo largo del pasillo en vez de repartidos en cuadrícula.
- **El techo alto no es una buena altura de montaje.** Colgar a doce metros aleja la antena de los dispositivos y llena la nave de rebotes. Preferimos montajes más bajos, sobre la estructura o en cabeceras de estantería, aunque haya que poner más equipos.
- **Los lectores de código suelen ser clientes pobres.** Muchos trabajan solo en 2.4 GHz, transmiten flojo y cambian de equipo con lógicas conservadoras. El diseño se hace desde ellos.

Por eso la medición en almacén se hace con carga real y con el mismo lector que usa el personal.

## Cómo abordamos un almacén

### Definimos qué se conecta y qué necesita

Un lector de inventario manda transacciones cortas y necesita continuidad, no velocidad. Una cámara sobre el muelle manda un flujo constante. Antes de contar equipos, listamos los dispositivos por tipo y por dónde se mueven.

### Medimos con la nave cargada

Un barrido con los pasillos vacíos entrega un mapa optimista que no volverá a repetirse. Medimos con la ocupación habitual y, cuando la temporada alta cambia mucho el llenado, dejamos previstas las ubicaciones adicionales aunque no se instalen todavía.

### Montamos siguiendo pasillos y cabeceras

Equipos a lo largo del corredor, con la antena adecuada al patrón que se quiere cubrir, y cabeceras de estantería para las zonas de preparación densa. Se documenta la altura y la orientación de cada uno, porque un equipo girado en un mantenimiento posterior cambia la cobertura sin que nadie lo relacione.

### Verificamos caminando el recorrido real

La prueba de aceptación consiste en recorrer el circuito de trabajo con el lector del personal y registrar dónde cae la señal y dónde cambia de equipo. Si el sistema se cae en el pasillo doce a las tres de la tarde, eso es lo que hay que reproducir.

## Exterior: lo que decide si el equipo sobrevive al año

En Panamá, un punto de acceso de patio enfrenta lluvia intensa, humedad permanente, sol directo y tormenta eléctrica. El equipo rara vez falla por radio: falla por agua y por sobretensión.

- **Grado de protección.** El mínimo razonable a la intemperie es IP66, estanco al polvo y resistente a chorros de agua desde cualquier dirección. Donde hay riesgo de inundación o exposición extrema, IP67.
- **El punto débil es la entrada del cable, no la carcasa.** Un conector mal sellado deja que el agua siga el cable hacia dentro del equipo, o peor, de vuelta hacia el conmutador. Se usan prensaestopas del fabricante y se deja siempre un lazo de goteo.
- **Cable exterior de verdad**, blindado y estabilizado contra rayos ultravioleta. Un cable de interior tendido por el patio se vuelve quebradizo en meses.
- **Puesta a tierra y protector de sobretensión.** El chasis se aterriza y se instala un protector donde el cable entra al edificio. Sin eso, una descarga cercana viaja por el cobre hasta el conmutador.
- **Ubicación con criterio.** El punto más alto del predio convierte al equipo en pararrayos: se busca altura útil, no máxima.

## Distancia, alimentación y enlaces entre naves

La restricción que ordena todo el proyecto es sencilla: **la alimentación por cable de red llega hasta 100 metros, y ese número incluye los latiguillos de los dos extremos.** Casi todos los problemas de un patio grande salen de esa cifra.

Cuando el punto a cubrir queda más lejos, hay tres caminos y los evaluamos en este orden:

1. **Fibra hasta un gabinete intermedio**, con conmutador y alimentación local. Es lo más caro de instalar y lo más barato de operar, y elimina el recorrido de cobre que trae las sobretensiones.
2. **Enlace punto a punto con antenas dirigidas** entre edificios con línea de vista despejada.
3. **Salto inalámbrico desde un equipo cercano**, solo si lo anterior es inviable y limitando a dos saltos.

Del lado del rack manda el presupuesto de energía del conmutador, no la cantidad de bocas: un conmutador corto reinicia equipos bajo carga sin dar ningún error claro.

## Qué entregamos en un proyecto de nave o patio

- Medición con la nave cargada y con el mismo lector que usa el personal
- Plano de montaje por pasillos y cabeceras, con altura y orientación de cada equipo
- Equipos exteriores con grado de protección adecuado a su ubicación
- Prensaestopas, lazo de goteo y sellado de cada entrada de cable
- Puesta a tierra del chasis y protector de sobretensión en el ingreso al edificio
- Enlace punto a punto entre naves cuando la distancia lo exige

## Otras páginas que te sirven

- [el método de medición interior](/wifi/site-survey-y-diseno-de-cobertura) se aplica igual dentro de una nave.
- [la zona administrativa del edificio](/wifi/wifi-para-oficinas-y-salas-de-juntas) exige un criterio distinto al del pasillo de picking.
- [continuidad del lector en movimiento](/wifi/roaming-y-wifi-en-varias-sucursales) decide si el operario termina su recorrido.
- [generación nueva en almacén](/wifi/wifi-6-cuando-vale-la-pena-cambiar) importa cuando hay muchos equipos a batería.
- [transportistas y personal externo](/wifi/wifi-de-invitados-y-portal-cautivo) necesitan acceso acotado en el muelle.
- [el servicio administrado de red inalámbrica](/nuestros-servicios) mantiene todo esto después de la puesta en marcha.
- [el índice de líneas de trabajo](/guias) recoge los demás frentes.
