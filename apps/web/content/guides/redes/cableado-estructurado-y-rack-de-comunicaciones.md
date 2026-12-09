---
title: "Cableado estructurado y rack de comunicaciones"
heading: "Cableado estructurado y rack de comunicaciones: la capa que dura veinte años"
description: "Cableado estructurado en Panamá: Cat5e, Cat6 y Cat6A, el límite de 100 metros, certificación de enlace permanente y cómo se ordena un rack que sí se puede mantener."
updated: "2026-11-20"
source: "/redes/cableado-estructurado-y-rack-de-comunicaciones"
faq:
  - q: "¿Cuánto cuesta un punto de red?"
    a: "Depende del recorrido, no del cable. Un punto en cielo raso accesible a veinte metros del rack y uno que exige romper pared, abrir tubería y reponer acabado no se parecen en costo. Por eso cotizamos después de ver el sitio y medir recorridos reales."
  - q: "¿Necesito Cat6A o me quedo con Cat6?"
    a: "Si el punto alimenta un escritorio, Cat6 es suficiente y lo será por años. Si alimenta un punto de acceso wifi, una cámara de alta resolución o es un tramo que no vas a poder cambiar sin romper obra, pon Cat6A."
  - q: "¿Sirve certificar si los equipos van a andar igual?"
    a: "Sirve para saber cuál de las dos cosas está mal el día que algo falle. Sin certificación, cada avería reabre la discusión entre cable y equipo. Con el informe en la mano, el cable queda descartado en un minuto."
  - q: "¿Puedo pasar datos por la misma bandeja de la energía?"
    a: "En tramos paralelos largos es una fuente directa de errores intermitentes. Si no existe bandeja separada, se usa canaleta con divisiones o tubería propia, y los cruces se hacen perpendiculares."
  - q: "¿Qué tamaño de gabinete me conviene?"
    a: "Cuenta las unidades de lo que va a entrar —paneles, switches, organizadores, UPS— y súmale entre un tercio y la mitad de espacio libre. Cambiar de gabinete después implica desmontar todo."
---

Los equipos se reemplazan cada cinco o siete años. El cable dentro de la pared se queda. Por eso la categoría que elijas, la distancia de cada tirada y la certificación de cada enlace deciden qué velocidad podrá alcanzar tu oficina dentro de una década sin volver a romper cielo raso.

## Cuando la falla intermitente vive en el cable

Hay un tipo de avería que agota a cualquiera: la computadora del fondo pierde conexión dos veces al día, siempre a distinta hora, siempre unos segundos. Se cambia el latiguillo, se cambia el puerto del switch, se reinstala el controlador de red, y la falla sigue. En muchos casos el culpable es la tirada permanente: un tramo que pasó de 100 metros porque se dio la vuelta por el pasillo, un par mal ponchado, o cuarenta metros paralelos a una bandeja eléctrica. Nada de eso se ve mirando el cable. Se ve con un certificador.

## Cat5e, Cat6 o Cat6A: cómo se elige sin pagar de más

Las tres categorías se ven idénticas por fuera y cuestan distinto por dentro. La diferencia práctica está en el ancho de banda del medio y en hasta dónde llega el 10G.

- **Cat5e** trabaja hasta 100 MHz y entrega gigabit en los 100 metros del canal. Sigue siendo válido para puestos comunes, pero no es lo que instalamos en obra nueva.
- **Cat6** llega a 250 MHz. Da gigabit sobrado y soporta 10G solo en tiradas cortas, del orden de 37 a 55 metros según el ruido del entorno.
- **Cat6A** duplica el ancho de banda a 500 MHz y sostiene 10G en el canal completo de 100 metros. Su conductor es más grueso, así que además pierde menos tensión cuando ese cable lleva PoE.

Mezcla habitual: Cat6A hacia puntos de acceso y cámaras, Cat6 hacia los escritorios, fibra entre armarios.

## El límite de 100 metros no es una recomendación

La norma TIA-568 reparte los 100 metros del canal así: hasta **90 metros de enlace permanente** —del patch panel a la roseta, dentro de la pared— y hasta **10 metros repartidos entre los latiguillos** de ambos extremos. No son 100 metros de cable disponible: son 90 más 10, y ese reparto es lo que hace que el enlace siga cumpliendo cuando alguien cambia un cable de parcheo.

Eso obliga a dos decisiones. **Dónde va el armario:** si un punto queda a más de 90 metros de recorrido real por bandeja, no se estira el cable, se pone un armario intermedio o se llega por fibra. **Cuánto latiguillo se usa:** tres metros en el rack más cinco en el escritorio ya consumieron ocho de los diez permitidos.

Hay dos formas de certificar. El **enlace permanente** mide solo la parte fija y es la que se garantiza, porque no cambia. El **canal** mide todo el trayecto con los latiguillos puestos, con límites algo más laxos porque incluye más conectores.

## Las reglas de instalación que evitan las fallas raras

### Separación de la energía

El cable de datos no viaja en la misma bandeja que el eléctrico, y cuando toca cruzarse se cruza a 90 grados. Un tramo largo pegado a una acometida introduce ruido que aparece como paquetes perdidos y nunca como un error obvio.

### Radio de curvatura y tensión de halado

Un cable doblado en ángulo cerrado o halado con fuerza cambia la geometría de los pares y arruina la diafonía. El daño es permanente: queda entero por fuera y fuera de norma por dentro.

### Un solo código de colores en todo el edificio

T568A o T568B, elegido y respetado de punta a punta. Mezclarlos produce un cruzado accidental que a veces anda a 100 Mbps y nunca a gigabit.

### Etiquetado en los dos extremos y certificación

Cada enlace lleva el mismo identificador en el panel y en la roseta, y se entrega un informe por punto con fecha y equipo de medición. Un tirado sin certificar es una promesa.

## El rack: unidades, aire, tierra y energía respaldada

Un gabinete de comunicaciones se mide en unidades de rack. Una **U equivale a 44,45 mm** de alto en el estándar de 19 pulgadas, y esa cuenta determina si tu compra entra o no entra.

- **Espacio libre planificado.** Un gabinete lleno al entregar no admite el siguiente equipo. Dejamos unidades libres y un organizador horizontal cada dos o tres.
- **Patch panel antes que switch.** El cable del edificio termina en el panel y nunca directo en el equipo activo, así se cambia el switch sin tocar la instalación fija.
- **Aire de adelante hacia atrás.** Si el gabinete está cerrado sin ventilación se acumula calor y aparecen reinicios que parecen fallas de software.
- **Puesta a tierra propia.** Barra de tierra en el gabinete, cada equipo conectado a esa barra y la barra al sistema del edificio, sin encadenar un aparato con otro.
- **UPS dimensionado por autonomía.** Se suma el consumo real del rack en vatios y se fija cuántos minutos debe aguantar.

## Qué recibes al cierre de la obra

- Tirado de puntos de red en Cat6 o Cat6A según su uso, por bandeja o tubería
- Rosetas, faceplates y patch panels instalados y ponchados
- Gabinete de pared o de piso montado, nivelado y con puesta a tierra
- Organizadores horizontales y latiguillos del largo correcto, no del que había
- Etiquetado idéntico en patch panel y en roseta, con el mismo identificador

## Con qué se conecta esta obra

- [El equipo activo al otro extremo](/redes/switches-administrables-para-empresas): lo que se conecta cuando el panel ya está ponchado y probado.
- [Cuánta potencia llega al final del tramo](/redes/poe-y-alimentacion-de-equipos-de-red): cuánto se pierde en el cobre lo decide el calibre del conductor.
- [Cuando el siguiente punto está al otro lado de la calle](/redes/enlaces-punto-a-punto-entre-sedes): sin ducto ni permiso de vía pública.
- [Los errores de CRC que aparecen solos](/nuestros-servicios): casi siempre terminan apuntando a una tirada dañada.
- [Cobertura inalámbrica de la oficina](/nuestros-servicios): dónde va cada antena se decide antes de tirar cable.
- [Qué más hacemos en obra](/nuestros-servicios)

## Dónde encaja esto

«Cableado estructurado y rack de comunicaciones» forma parte de nuestro bloque de infraestructura de red: ahí está [Soluciones](/guias).
