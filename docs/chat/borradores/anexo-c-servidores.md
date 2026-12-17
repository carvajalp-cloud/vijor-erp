# Anexo C — Servidores vigilados (BORRADOR, pendiente revisión de abogado)

Plantilla prevista: 2027-01-A6 = A5 + este anexo, solo en contratos con líneas `servidores_*`. No se activa sin el aprobado de Pablo.

1. **Alcance.** EL PROVEEDOR vigila los servidores listados en la propuesta aceptada, en el plan contratado para cada uno:
   - **Vigilancia:** salud del servidor, búsqueda diaria de vulnerabilidades, alertas e informe mensual. No incluye aplicar parches.
   - **Administrado:** lo anterior, más los parches mensuales del sistema operativo y de los programas compatibles, los parches críticos fuera de ciclo y la verificación del servidor después de parchar.
   - **Crítico:** lo anterior, más un punto de restauración antes de cada ventana y una revisión trimestral de la configuración segura.

   Solo se atienden los sistemas con soporte del fabricante que lista la ficha vigente.
2. **Exclusiones.** No forman parte del servicio y se cotizan aparte:
   - los cambios de versión mayor;
   - el software a la medida, los ERP y las bases de datos de terceros;
   - la recuperación después de un ataque (por hora);
   - los respaldos, las licencias y los equipos.
3. **Ventana de mantenimiento.** Las partes acuerdan por escrito una ventana mensual. EL PROVEEDOR avisa a EL CLIENTE 24 horas antes de cada ventana y le informa el resultado al terminarla.
4. **Aprobaciones.** EL PROVEEDOR no reinicia un servidor que EL CLIENTE haya marcado como crítico, ni aplica un parche crítico fuera de la ventana, sin la aprobación de EL CLIENTE. Esa aprobación se registra en el sistema de EL PROVEEDOR por WhatsApp, por correo o en el portal.
5. **Respaldo.** EL CLIENTE mantiene un respaldo vigente y restaurable de cada servidor antes de la primera ventana y durante todo el contrato. Sin ese respaldo, EL PROVEEDOR puede posponer la ventana sin incumplir.
6. **Software de terceros.** EL PROVEEDOR no responde por fallas causadas por un parche publicado por el fabricante del sistema o del programa. Cuando sea técnicamente posible, revierte ese parche y deja constancia en el ticket.
7. **Tiempos de atención.** *(Solo si se enciende la bandera `servidores_tiempos`.)*

   | Caso | Aviso | Atención |
   |---|---|---|
   | Servidor caído o señal de ataque | 15 minutos | Inmediata |
   | Vulnerabilidad crítica | 1 hora | 72 horas, con aprobación |
   | Vulnerabilidad alta | 4 horas hábiles | 7 días |
   | Vulnerabilidad media o baja | En el informe mensual | En la ventana mensual |

   Estos tiempos se rigen por la cláusula «Niveles de servicio».
8. **Accesos administrativos.** Las credenciales de administrador que EL CLIENTE entregue se guardan solo en la bóveda cifrada de EL PROVEEDOR, nunca en texto plano en el ERP, en correos ni en tickets. EL CLIENTE puede cambiarlas en cualquier momento y debe avisar el cambio.
9. **Confidencialidad.** La información de los servidores (vulnerabilidades, configuraciones e informes) es información confidencial en los términos del Anexo A y no se comparte con terceros, salvo con las plataformas de vigilancia y parcheo que lista el Anexo B como subprocesadores.
10. **Sistemas sin soporte del fabricante.** Si un servidor queda sin soporte del fabricante (por ejemplo, Windows Server 2016 desde enero de 2027), EL PROVEEDOR lo avisa con 60 días de anticipación. Desde esa fecha, ese servidor pasa al plan Vigilancia, sin parches, hasta que EL CLIENTE lo actualice.
