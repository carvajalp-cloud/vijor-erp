---
title: "Licenciamiento de Windows y servidores: OEM, retail y volumen"
heading: "Licenciamiento de Windows y servidores: qué compraste y qué te falta"
description: "Cómo se licencia Windows en una empresa: OEM, retail o volumen, requisitos de la actualización a Pro, y Windows Server por núcleos con CAL de usuario o de dispositivo."
updated: "2026-11-20"
source: "/microsoft/licenciamiento-de-windows-y-servidores"
faq:
  - q: "¿Puedo pasar de la edición doméstica a Pro con una licencia de actualización por volumen?"
    a: "No. Esa licencia parte de un equipo que ya corre una edición Pro que califique. Desde la edición doméstica hay que resolverlo por otra vía, y en la práctica suele salir mejor reponer el equipo con la edición correcta de fábrica."
  - q: "¿La licencia de fábrica se puede pasar a otra computadora?"
    a: "La licencia preinstalada está atada al equipo con el que se vendió: ese es su modelo, acompañarlo durante su vida útil. Si el equipo se retira, la licencia se retira con él."
  - q: "¿Cuántas licencias de núcleo necesita mi servidor?"
    a: "Tantas como núcleos físicos tenga, con dos pisos que se aplican siempre: ocho por cada procesador físico y dieciséis por servidor como mínimo. Un servidor pequeño de un solo procesador de cuatro núcleos igual paga dieciséis."
  - q: "¿Conviene el permiso por usuario o el permiso por dispositivo?"
    a: "Cuenta personas y cuenta dispositivos, y compra el menor de los dos. Si diez personas se turnan en tres terminales, gana el modelo por dispositivo. Si cinco personas usan cada una laptop y teléfono, gana el modelo por usuario."
  - q: "¿Necesito permisos de acceso si el servidor solo guarda archivos?"
    a: "Sí. El permiso se exige por acceder al servidor, sin importar para qué. Solo el escritorio remoto añade otro permiso encima del base."
---

La suscripción de nube y la licencia del sistema operativo son contratos separados, y confundirlos es el error más caro de esta línea. Una laptop nueva trae su licencia atada a esa máquina; una actualización de edición exige venir de una edición concreta; y un servidor se licencia dos veces, por sus núcleos y por quién lo usa.

## Las tres facturas que faltan siempre

La primera: se compraron veinte computadoras con la edición doméstica preinstalada porque era la que había en la tienda, y ahora ninguna puede entrar a la administración de la empresa ni cifrar su disco. La segunda: se migró el correo a la nube y alguien dio por hecho que la suscripción también legalizaba el sistema de las máquinas. La tercera: se compró el servidor con sus licencias de núcleo y nadie compró los permisos de acceso de quienes lo usan a diario.

## Los tres canales por los que llega Windows, y qué edición trae cada uno

La misma versión del sistema se distribuye por tres vías distintas, y no ofrecen lo mismo.

**Preinstalado en el equipo.** La licencia viene con la máquina de fábrica, incluida en su precio, y por este canal se distribuyen la edición doméstica y la edición Pro. Conviene pedir explícitamente la Pro al cotizar: el sobreprecio es una fracción de lo que cuesta corregirlo después máquina por máquina.

**Producto empaquetado, de venta al público.** También ofrece la doméstica y la Pro. Es la caja que se compra suelta, pensada para un equipo armado o para reponer una licencia. Para una flota es el camino más caro y el más difícil de inventariar.

**Licenciamiento comercial por volumen.** Aquí no aparece la edición doméstica: se ofrecen la actualización a Pro, la edición Enterprise y su variante de mantenimiento a largo plazo. Es el único canal con administración centralizada de licencias.

## Cómo se ordena un parque heredado

### Separar por edición, no por antigüedad

El corte que importa no es qué máquina es vieja, sino cuál corre la edición doméstica. Esas son las que no pueden entrar a la administración centralizada ni cumplir las reglas de cifrado, por muy nuevas que sean.

### Contar cuáles vinieron con licencia de fábrica

La etiqueta o el registro de compra dicen si la licencia viaja con la máquina. Ese conteo separa lo que ya está resuelto de lo que hay que comprar.

### Decidir qué se actualiza y qué se reemplaza

En un equipo con siete años, pagar una licencia de actualización rara vez compensa frente a reponerlo con su licencia incluida y el sistema ya al día.

## Actualizar de edición tiene un requisito previo que casi nadie lee

**La actualización a Pro por volumen parte de Pro.** Esa licencia lleva un equipo desde una versión anterior de la edición Pro a la actual. No es un camino desde la edición doméstica: el equipo tiene que estar ya en una edición Pro que califique. Comprar actualizaciones para máquinas domésticas es dinero que no compra nada.

**Las ediciones Enterprise se licencian por persona, no por máquina.** Se ofrecen en dos niveles, y el superior incorpora la protección de punto final del plan avanzado. Ambos exigen la edición Pro como sistema que califica, así que Enterprise se suma sobre Pro y no lo sustituye en la compra del equipo. Esa suscripción aporta además:

- **Cinco instalaciones simultáneas por usuario licenciado.**
- **Activación por suscripción**, que pasa un equipo de Pro a Enterprise sin desplegar otra imagen ni administrar claves.
- **Treinta y seis meses de soporte** sobre cada entrega anual de características.

Y ninguna suscripción de nube convierte en genuina una instalación de Windows que no lo es.

## Windows Server se paga dos veces: por núcleos y por quién lo usa

Aquí es donde más presupuestos se quedan cortos, porque las dos mitades se cotizan por separado y solo una es obvia.

**Primera mitad: los núcleos.** Las licencias necesarias igualan la cantidad de núcleos físicos de la máquina, con dos mínimos que se aplican siempre: al menos ocho por cada procesador físico y al menos dieciséis por servidor. Se venden en paquetes de dos y de dieciséis. Un servidor de dos procesadores con ocho núcleos cada uno necesita dieciséis licencias.

La edición decide cuántos entornos de sistema puedes correr sobre ese hierro: la estándar permite dos, y la de centro de datos permite cualquier cantidad.

**Segunda mitad: los permisos de acceso.** Cada usuario o cada dispositivo que accede al servidor necesita su licencia de acceso base, y hay que elegir modelo. **Por usuario:** una persona accede desde cualquier dispositivo. **Por dispositivo:** cualquier persona accede desde ese aparato, lo que conviene cuando varias se turnan en la misma terminal.

**Escritorio remoto es un permiso adicional** que se suma al de acceso base, no lo reemplaza. Es la omisión más frecuente cuando se monta un sistema contable y todos entran por escritorio remoto.

## Datos que hacen falta para cotizar un servidor sin sorpresas

- Cantidad de procesadores físicos y de núcleos por procesador de la máquina.
- Cuántas máquinas virtuales van a correr sobre ese hierro, hoy y en dos años.
- Cuántas personas distintas acceden al servidor y desde cuántos dispositivos cada una.
- Si alguien va a entrar por escritorio remoto, y cuántos en simultáneo.

## Cómo ordenamos el licenciamiento de una empresa

### Inventario con la edición a la vista

Una fila por equipo con su edición, su versión y su procedencia. Sin eso, cualquier cotización es una adivinanza.

### Separar lo resuelto de lo faltante

Las máquinas que ya traen su licencia de fábrica salen de la lista de compra. Suelen ser más de las que la empresa cree.

### Cotizar el faltante por canal

Actualización, reposición del equipo o suscripción por persona. Las tres rutas resuelven, y no cuestan lo mismo según cuántos equipos y de qué edad.

## Lo que suele venir con esto

La suscripción de nube es otro contrato y se decide por separado: [qué entra en cada cuenta](/microsoft/microsoft-365-para-empresas). Antes de comprar equipos conviene cerrar también [la elección de suscripción](/microsoft/que-plan-de-microsoft-365-me-conviene). Los equipos nuevos se pueden entregar ya configurados sin que un técnico los abra, y eso se prepara desde [la consola de administración de dispositivos](/microsoft/intune-y-gestion-de-dispositivos).

La protección del servidor y del punto final tiene su propio esquema, que detallamos en [las tres familias de Defender](/microsoft/defender-y-seguridad-de-identidad).

Los equipos, monitores y accesorios los cotizamos junto con las licencias: mira [servicios](/nuestros-servicios) y escríbenos por [contacto](/cotizar).

## Dónde encaja esto

«Licenciamiento de Windows y servidores» cae dentro de Microsoft y nube, y ese bloque cuelga de [Soluciones](/guias).
