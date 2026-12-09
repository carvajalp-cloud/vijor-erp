---
title: "Instalación y puesta en marcha del enlace"
heading: "Instalación y puesta en marcha del enlace: del permiso al acta de encendido"
description: "Instalación de un enlace empresarial: última milla, obra civil, pruebas ópticas de aceptación y el acta de encendido que deja el servicio documentado y medible."
updated: "2026-11-20"
source: "/internet/instalacion-y-puesta-en-marcha-del-enlace"
faq:
  - q: "¿Cuánto se demora realmente instalar un enlace empresarial?"
    a: "El rango es tan amplio que dar un plazo sin ver el sitio sería inventarlo. Si ya existe hilo muerto hasta el piso y el rack está listo, el encendido es cuestión de una visita. Si hay que canalizar desde la vía pública y tramitar permiso, el proyecto se mide en semanas. Comprometemos que la inspección previa dé una fecha realista."
  - q: "¿Desde cuándo cuenta el compromiso de disponibilidad?"
    a: "Desde la fecha y hora del acta de encendido, y por eso el acta importa. Un compromiso mensual del 99,9 por ciento tolera unos 43 minutos al mes; uno del 99,5, tres horas y media. Sin fecha documentada y sin mediciones propias no hay cómo sostener que el proveedor incumplió."
  - q: "¿Qué pruebas debo exigirle al instalador?"
    a: "Tres, y por escrito: potencia óptica recibida en el terminal con su rango, pérdida del enlace medida con fuente y medidor contra el presupuesto del trayecto, y velocidad negociada más contadores de error en el puerto eléctrico."
  - q: "¿Qué pasa con mi dirección pública al cambiar de proveedor?"
    a: "Cambia, salvo que anuncies un bloque propio. Antes del corte hay que bajar el tiempo de vida de los registros de nombre, actualizar los permisos por dirección de tus proveedores, reconfigurar los túneles y ajustar las reglas de publicación. Olvidar uno produce una falla que parece del enlace nuevo."
  - q: "¿Y si al final el enlace nuevo tampoco rinde?"
    a: "Con línea base del día del encendido la conversación es corta: comparas lo que rinde hoy contra el primer día y sabes si se degradó o si nunca cumplió. Si rinde lo prometido y la oficina se queja, el problema está adentro, empezando por [simetría, reparto y cola de salida](/internet/simetrico-asimetrico-y-contencion) y por [el dimensionamiento del enlace](/internet/cuanto-ancho-de-banda-necesita-mi-empresa), que casi siempre revela algo."
---

Entre la firma del contrato y el primer día en que la oficina trabaja bien hay una acometida, un permiso de edificio, un rack, unas pruebas ópticas y una configuración de borde. Si alguna se salta, el enlace enciende igual y falla dos meses después.

## El enlace se contrató en marzo y sigue sin encender en junio

Casi ningún atraso es del papeleo comercial. Se atasca en la última milla: el tramo entre la caja del proveedor y el rack dentro de tu local. Necesita canalización, permiso de la administración del edificio y trabajo fuera de horario, y nada de eso lo controla quien te vendió el plan. Hay un segundo atasco menos visible: el enlace llega, alguien lo conecta al primer puerto libre y no queda documentación.

## La última milla es donde se pierde el tiempo

«Última milla» es el tramo final entre la red del proveedor y tu equipo. Corto en metros, se lleva la mayor parte del plazo porque involucra a gente que no es el proveedor:

- **Punto de entrega.** Dónde termina la responsabilidad del proveedor: la caja de la calle, el cuarto de comunicaciones o tu rack. La diferencia son metros de obra.
- **Ruta física hasta el rack.** Canalización existente o nueva, bandejas, pasos de piso. Media hora de inspección evita casi toda sorpresa.
- **Permiso de la administración.** Autorización, seguro del contratista y ventana de trabajo. Es el trámite que más días consume y el que más tarde se inicia.
- **Espacio y energía en el rack.** Unidades libres, tomas, respaldo y ventilación. Un terminal sobre un archivador es una falla intermitente esperando su turno.
- **Aterrizaje y protección.** Tierra del rack y descargadores; en Panamá no es un extra.

Si la sede no admite obra, la conversación se parece más a [el camino por antena satelital](/internet/internet-satelital-para-empresas), con sus propias reglas de montaje.

## Nuestro proceso de cuatro pasos aplicado a un enlace

### Diagnóstico

Visita al sitio, revisión del punto de entrada, del rack y de la energía, y medición de lo que hoy consume la operación. De aquí sale qué capacidad y qué obra.

### Propuesta

El enlace recomendado, el equipo de borde, la obra y quién hace cada parte. Si hay dos caminos razonables, van los dos con su costo.

### Implementación

Coordinación con el proveedor y el edificio, obra, montaje, pruebas, configuración del borde y ventana de corte. Termina con el acta firmada.

### Soporte

Vigilancia del enlace, atención de fallas y reclamos al proveedor con mediciones propias. Atendemos en horario de oficina, días hábiles.

## Pruebas de aceptación: lo que se mide antes de dar por bueno el enlace

Un enlace que enciende no es un enlace aceptado. Estas mediciones quedan escritas.

**Potencia óptica recibida.** Se mide en el punto de entrega y en el terminal, y se compara contra el rango de operación del equipo. Un valor dentro de rango pero cerca del límite inferior es una falla programada: un conector sucio lo saca y el enlace empieza a cortarse.

**Pérdida por el método de inserción.** Con fuente estabilizada y medidor se mide la atenuación extremo a extremo. Como referencia de certificación, una conexión acoplada no debería superar 0,75 dB y un empalme por fusión 0,3 dB. Sumadas las del trayecto sale el presupuesto de pérdida.

**Reflectometría cuando la medición no cuadra.** El reflectómetro recorre el hilo y ubica el evento: conector mal terminado, empalme flojo, curvatura excesiva.

**Limpieza e inspección de conectores.** Causa número uno de pérdida en instalaciones nuevas, y la más barata de corregir.

**Negociación y errores en el puerto eléctrico.** Velocidad, dúplex y contadores de error entre el terminal y el conmutador. Un puerto negociado a cien megabits por un latiguillo dañado convierte un enlace de gigabit en uno de cien.

## Qué queda documentado el día del encendido

- Acta con fecha, hora de inicio y nombre de quien recibe: desde ahí corre el compromiso de disponibilidad.
- Potencia óptica y pérdida del enlace medidas, con el equipo y la fecha.
- Línea base: caudal en ambos sentidos y retardo con el enlace ocioso y saturado.
- Direcciones públicas, prefijo, puerta de enlace y servidores de nombres, en un documento y no en un mensaje.
- Configuración del borde respaldada, con fecha y ubicación del respaldo.
- Prueba de conmutación al respaldo, cronometrada, si hay dos caminos.

## La ventana de corte y el primer día

Cambiar de enlace implica un momento en que el tráfico deja de salir por un lado y sale por el otro. Se planifica.

Dejamos el enlace nuevo encendido y probado en paralelo días antes de mover nada. La ventana de corte va fuera de horario productivo: cambiar la ruta por omisión y verificar servicio por servicio. Si algo no responde, se devuelve la ruta en minutos.

Cuatro cosas se rompen en un cambio de enlace y van en la lista antes de empezar: los registros de nombre que apuntan a la dirección anterior, los permisos por dirección que terceros tengan para ti, los túneles cifrados hacia otras sedes y las reglas de publicación.

La primera semana el enlace queda bajo observación. Si hay un segundo camino, es el momento de probar la conmutación, como se describe en [la prueba de conmutación cronometrada](/internet/enlace-de-respaldo-y-failover), que se hace desconectando a propósito.

## Quiénes hacemos esto

Vijor Networks es una empresa panameña que arrancó en 2009 en Ciudad de Panamá. El mismo equipo que enciende un enlace configura el cortafuegos, la conmutación y el radio que van encima, y eso evita que tres proveedores se señalen entre ellos.

Más en [nosotros](/) y en [internet empresarial](/nuestros-servicios). Si todavía eliges proveedor, revisa [qué preguntar antes de firmar](/internet/fibra-optica-para-empresas), que resume el contrato.

## Dónde encaja esto

«Instalación y puesta en marcha del enlace» pertenece al área de internet empresarial. Las ocho, en [Soluciones](/guias).
