# ROOMITY

ROOMITY es una aplicación web para organizar un piso compartido. Cada integrante puede consultar las tareas pendientes, registrar gastos, revisar los saldos y actualizar la lista de la compra. La interfaz se adapta al móvil y al ordenador.

## Funcionalidades

| Área | Qué permite hacer |
| --- | --- |
| Inicio | Consultar la próxima tarea, el saldo personal y los productos pendientes de compra. |
| Pisos | Crear un piso, invitar a otros integrantes con un código y cambiar entre los pisos de la cuenta. |
| Tareas | Crear y editar tareas por categoría, asignar un responsable, fijar una fecha y actualizar su estado. |
| Gastos y saldos | Registrar quién pagó, elegir entre qué integrantes se divide el importe y consultar cuánto debe o tiene a favor cada persona. También se pueden anotar los pagos hechos fuera de la aplicación. |
| Lista de la compra | Añadir productos, marcarlos como comprados o pendientes y eliminarlos. |
| Cuenta | Registrarse, editar el perfil, cambiar la contraseña y generar un código de recuperación. |

## Cómo está desarrollada

La interfaz está escrita en **HTML, CSS y JavaScript**. Los recursos de instalación, el icono y el diseño de pantalla pequeña permiten usar la versión web desde la pantalla de inicio del iPhone cuando está disponible en una dirección HTTPS.

El navegador usa `GET /api/state` para consultar el estado de la cuenta y `POST /api/action` para guardar cambios. El servidor valida los datos y comprueba la pertenencia al piso antes de modificarlo. Los gastos se calculan en céntimos enteros para que la suma de las partes coincida con el importe original. Las contraseñas y los códigos de recuperación se guardan mediante hashes con sal y las sesiones usan una cookie `HttpOnly`.

| Ruta | Responsabilidad |
| --- | --- |
| [`static/`](static/) | Pantallas, estilos, logotipo e iconos. |
| [`src/domain.mjs`](src/domain.mjs) | Reglas de pisos, tareas, gastos, pagos y compra. |
| [`src/accounts.mjs`](src/accounts.mjs) | Cuentas, sesiones y recuperación. |
| [`src/worker.mjs`](src/worker.mjs) | Peticiones HTTP y persistencia de los cambios. |
| [`server.js`](server.js) | Servidor local de Node.js y conexión con SQLite. |
| [`drizzle/0000_roomity.sql`](drizzle/0000_roomity.sql) | Esquema inicial de la base de datos. |

## Ejecutar en Visual Studio

1. Instala **Node.js 24 o posterior**. El proyecto arranca sin instalar paquetes adicionales.
2. En Visual Studio, selecciona **Archivo → Abrir → Carpeta** y abre la carpeta que contiene `package.json`.
3. En la terminal de Visual Studio, ejecuta `node server.js`. En Windows también puedes abrir `iniciar_windows.bat`.
4. Abre [http://127.0.0.1:4173](http://127.0.0.1:4173) y pulsa **Acceder a la cuenta de demostración** para recorrer la aplicación con datos de ejemplo, o crea una cuenta nueva.

Detén el servidor con `Ctrl+C` y vuelve a iniciarlo para cargar los cambios que hayas hecho en el código. Los datos se guardan en `.local/roomity.sqlite` y se conservan al reiniciar. Este archivo se crea en el primer arranque. La copia local y la versión alojada usan bases de datos independientes.

## Pruebas

```bash
node --test
```

Las pruebas comprueban las cuentas y la recuperación, las operaciones de un piso, el reparto de gastos, las escrituras simultáneas y la persistencia tras reiniciar el servidor local.
