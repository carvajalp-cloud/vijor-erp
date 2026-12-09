---
title: "Punto de venta y código de barras: impresora, lector y red"
heading: "Punto de venta y código de barras: la impresora, el lector y la conexión que sostiene la caja"
description: "Punto de venta: impresora térmica de recibos de 58 u 80 mm, lector de código de barras 1D o 2D y la conexión que hace que la caja no se detenga."
updated: "2026-11-20"
source: "/equipos/punto-de-venta-y-codigo-de-barras"
faq:
  - q: "¿58 u 80 milímetros?"
    a: "Ochenta si el recibo lleva logotipo, desglose de impuestos, promociones o un código impreso, que es el caso de casi cualquier comercio con inventario. Cincuenta y ocho solo para tickets muy cortos o terminales que se llevan en la mano. Cambiar de ancho después obliga a cambiar la impresora entera, así que es una decisión que conviene tomar mirando el recibo que quieres imprimir dentro de dos años."
  - q: "¿Qué es ESC/POS y por qué debo preguntarlo?"
    a: "Es el juego de comandos que la mayoría de los programas de caja usan para hablar con una impresora de recibos: cortar el papel, abrir la gaveta, cambiar el tamaño de letra. Si la impresora lo soporta, va a funcionar con el sistema que uses hoy y con el que contrates después. Si depende de un controlador propio, el día que cambies de programa la impresora se convierte en un adorno."
  - q: "¿Un lector de código de barras lee códigos de respuesta rápida?"
    a: "Solo si es un lector de imagen bidimensional. Los lectores de rayo láser leen únicamente códigos de barras clásicos, y tampoco pueden leer nada mostrado en una pantalla, porque necesitan luz reflejada por una superficie. Si tus clientes van a presentar cupones o entradas en el teléfono, el lector bidimensional no es una mejora opcional: es el requisito."
  - q: "¿Necesito imprimir mis propias etiquetas de código de barras?"
    a: "Solo para lo que no trae código de fábrica: producción propia, artículos a granel, activos internos o mercancía sin etiqueta del fabricante. Todo lo que llega empaquetado ya trae su código de producto impreso, y lo correcto es leerlo y asociarlo a tu artículo en el sistema, no pegarle una etiqueta encima."
  - q: "¿Qué pasa si se cae el internet y mi sistema de caja está en la nube?"
    a: "Depende de si el programa tiene modo de contingencia local, y hay que preguntarlo antes de contratarlo. Si no lo tiene, la caja se detiene. Las dos defensas son un enlace de respaldo que entre solo cuando el principal falla y un procedimiento escrito de venta manual para los minutos de corte. Cualquiera de las dos cuesta menos que una fila que se va."
  - q: "¿Puedo usar la impresora del punto de venta para imprimir etiquetas?"
    a: "No conviene. Una impresora de recibos usa rollo continuo sin adhesivo y no está pensada para cortar etiqueta por etiqueta ni para pegar. Las etiquetas de producto se imprimen en un equipo de etiquetas, que maneja el rollo con separación y el material adhesivo. Son dos equipos distintos aunque compartan la técnica térmica."
  - q: "¿La caja puede ir por wifi?"
    a: "Se puede pero no se recomienda para la caja fija. Un mostrador funcionando por la misma red inalámbrica que usan los clientes hereda cualquier saturación de esa red justo en el peor momento. Lleva un punto de red por cable al mostrador y deja el wifi para el inventario en mano y para los equipos que sí se mueven."
---

Una caja se detiene por tres motivos y ninguno es el programa: el recibo no sale, el lector no lee el código del celular del cliente, o la red se cayó y el sistema en la nube dejó de responder. Estas son las decisiones de equipo que evitan los tres, con los números que hay que mirar antes de comprar.

## El mostrador se elige por precio y se sufre por milímetros

El equipo de caja se compra normalmente al final, cuando el sistema ya está contratado y el presupuesto está apretado. Ahí se toman tres decisiones sin datos. Se elige el ancho de papel más barato y meses después el recibo no cabe la descripción del producto ni el código de la promoción. Se elige un lector de rayo láser y resulta que la mitad de los clientes llega con un cupón en la pantalla del teléfono, que ese tipo de lector no puede leer. Y se conecta todo por un puerto suelto sin pensar en qué pasa cuando el enlace se cae con doce personas en fila. Los tres errores cuestan poco de corregir el día de la compra y bastante después, porque cambiar el equipo de una caja implica parar la caja.

## La impresora de recibos: 58 u 80 milímetros

Casi todas las impresoras de mostrador son térmicas directas: no llevan tinta ni cinta, calientan un papel sensible y por eso tienen tan pocas piezas móviles y tan poco mantenimiento. La decisión importante es el ancho del rollo.

- **58 milímetros.** Recibos cortos, pocos artículos por venta, equipos portátiles y de mostrador pequeño. La línea de texto es angosta, así que las descripciones largas se cortan o se parten en dos renglones. No es la elección adecuada si el recibo lleva logotipo, promociones, desglose de impuestos o un código de respuesta rápida.
- **80 milímetros.** Es el estándar de supermercados, farmacias y restaurantes por una razón práctica: caben más caracteres por línea, el desglose se lee, el logotipo sale reconocible y el código impreso se escanea sin problemas. Los modelos de este ancho suelen imprimir a 200 milímetros por segundo o más, lo que se nota cuando hay fila.

**Compatibilidad.** Pregunta siempre por el juego de comandos ESC/POS. Es el lenguaje que casi todos los programas de caja hablan, y una impresora que lo soporta funciona con el sistema que tengas hoy y con el que contrates dentro de dos años. Una impresora que solo funciona con su propio controlador te ata al programa.

**Conexión.** USB es lo más simple para una caja con computadora al lado. Ethernet es mejor para caja fija, porque la impresora deja de depender de que la computadora esté encendida y puede ser compartida. Bluetooth y wifi tienen sentido en un punto móvil, en una terminal en mano o en un restaurante donde el mesero cobra en la mesa.

**Una advertencia contable.** El papel térmico se decolora con el calor, la luz y el tiempo. Un recibo térmico guardado en una carpeta al sol se vuelve ilegible. Para cualquier comprobante que debas conservar, la copia que vale es la digital, no el rollo.

## Cómo eliges el lector de código de barras

### Lector de rayo láser, solo unidimensional

Proyecta una línea roja y mide la luz reflejada. Es rápido y económico con etiquetas limpias, bien impresas y planas. Falla con códigos gastados, arrugados o de bajo contraste, y no puede leer nada en una pantalla porque una pantalla emite luz en vez de reflejarla. Sirve para una bodega con etiquetas propias y recién impresas.

### Lector de imagen unidimensional

Toma una fotografía del código en lugar de barrerlo con un rayo. Al no tener espejo móvil aguanta mejor las caídas y lee códigos desgastados o impresos con poco contraste. Cuesta algo más que el láser y es la elección sensata para un mostrador donde llegan etiquetas de muchos proveedores distintos.

### Lector de imagen bidimensional

Lee tanto los códigos de barras clásicos como los códigos de respuesta rápida y los cuadrados de matriz de datos, en cualquier orientación y desde la pantalla de un teléfono. Es el único tipo que sirve si tu operación acepta cupones digitales, entradas, tarjetas de fidelidad en el celular o pagos con código. En 2026 es la opción por defecto salvo que sepas con certeza que nunca vas a leer una pantalla.

### Con cable o inalámbrico

El lector con cable no tiene batería que cargar y es lo correcto en una caja fija. El inalámbrico se justifica cuando hay que ir hasta el producto en lugar de traer el producto al lector: inventario en estantería, recepción de mercancía, artículos voluminosos. Si eliges inalámbrico, mira el alcance real y qué hace el lector cuando sale de cobertura, porque los buenos guardan las lecturas y las envían al volver.

## Código de barras o código de respuesta rápida

Los dos formatos no compiten: guardan cantidades de información muy distintas y se usan para cosas distintas.

**Códigos de una dimensión.** Las barras verticales de toda la vida. Guardan del orden de decenas de caracteres, típicamente un número de artículo. Los dos que vas a encontrar son el de producto de retail, impreso por el fabricante en el empaque, y el alfanumérico de uso interno, que es el que se imprime en la etiqueta propia de una empresa. El código no guarda el precio ni la descripción: es una llave que apunta a un registro en tu base de datos, y esa es exactamente la razón por la que cambiar el precio no exige reimprimir etiquetas.

**Códigos de dos dimensiones.** Guardan información en alto y ancho, de cientos a miles de caracteres, y llevan corrección de errores, así que siguen leyéndose con una parte del código dañada. Aquí entran el código de respuesta rápida y la matriz de datos, que es la que se usa en piezas pequeñas porque ocupa menos espacio.

**La regla práctica.** Si el código solo tiene que identificar un artículo dentro de tu sistema, el formato de una dimensión hace el trabajo y las etiquetas cuestan menos. Si necesitas meter un lote, una fecha de vencimiento, un número de serie o una dirección web dentro del propio código, o si vas a leer desde teléfonos, necesitas el de dos dimensiones. Y una vez que hayas comprado un lector bidimensional, ya no tienes que volver a elegir: lee los dos.

## Qué lleva un mostrador que no se detiene

- Impresora térmica de recibos con juego de comandos ESC/POS confirmado por escrito en la cotización.
- Ancho de rollo decidido por el contenido del recibo, no por el precio del papel: 80 milímetros si lleva logotipo o desglose.
- Conexión Ethernet en caja fija para que la impresora no dependa de una computadora encendida.
- Lector de imagen bidimensional si aceptas cupones, entradas o pagos desde la pantalla del cliente.
- Soporte o base para el lector, de modo que quede en posición de lectura sin sostenerlo.
- Equipo de caja fijo, formato compacto o todo-en-uno, con puertos suficientes para impresora, lector y gaveta.
- Sistema de alimentación ininterrumpida en la caja: un corte de dos segundos reinicia la venta en curso.
- Red por cable hasta el mostrador; el wifi de la sala es para los clientes, no para la caja.
- Rollos de repuesto y el procedimiento de cambio pegado dentro de la tapa, para que no dependa de una persona.
- Plan escrito de qué hacer cuando el enlace a internet se cae con clientes esperando.

## Puesta en marcha de un mostrador

### Diagnóstico

Cuántas cajas, qué sistema de punto de venta usas, si el sistema vive en la nube o en un servidor local, qué llega al mostrador para escanearse y qué debe aparecer impreso en el recibo.

### Propuesta

Modelos concretos de impresora y lector con el ancho y el tipo ya decididos, la forma de conexión de cada uno y el punto de red que hay que llevar hasta el mostrador.

### Implementación

Instalación fuera del horario de atención, prueba con productos reales del inventario y con un cupón en pantalla, y una venta completa de principio a fin antes de dar por terminado.

### Soporte

El personal de caja recibe el procedimiento de cambio de rollo y el de reinicio. Nuestro personal de soporte atiende en horario hábil: lunes a viernes de 8:00 a. m. a 6:00 p. m. y sábados de 8:00 a. m. a 12:00 m. (solo remoto).

## Lo que sostiene la caja por detrás

- La máquina que corre el programa de caja: [qué formato conviene en un mostrador](/equipos/computadoras-de-escritorio-y-todo-en-uno).
- Cuando el sistema vive en la nube, cobrar depende del enlace: [internet empresarial](/nuestros-servicios).
- La red del mostrador no debe ser la de los clientes: [wifi administrado](/nuestros-servicios).
- Para cambiar las máquinas de caja junto al resto: [cuándo toca reemplazar cada equipo](/equipos/renovacion-del-parque-de-computadoras), o pásalas a [una cuota mensual con reemplazo incluido](/equipos/hardware-como-servicio).
- Todas las páginas en [soluciones](/guias).
