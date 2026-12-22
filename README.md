# ROOMITY

ROOMITY es una aplicación web para organizar un piso compartido. Cada integrante puede consultar las tareas pendientes, registrar gastos, revisar los saldos y actualizar la lista de la compra. La interfaz se adapta al móvil y al ordenador.

## Abrir ROOMITY en Windows

1. Descarga el ZIP de **Roomity_Final (`v-E3.1`)** y descomprime la carpeta. [Descargar ROOMITY para Windows x64](https://github.com/AdrianGarciaLopez/Roomity_app/releases/download/v-E3.1/ROOMITY_Windows_revision.zip)
2. Haz doble clic en `ROOMITY.exe`. Se abrirá la aplicación en el navegador predeterminado.
3. Pulsa **Acceder a la cuenta de demostración** para ver el piso de ejemplo con tareas, gastos y productos.

> [!IMPORTANT]
> Al abrir `ROOMITY.exe`, Microsoft Defender SmartScreen puede mostrar **«Windows protegió su PC»** porque el ejecutable no tiene firma digital.
>
> Si descargaste el ZIP de la [publicación oficial de Roomity_Final](https://github.com/AdrianGarciaLopez/Roomity_app/releases/tag/v-E3.1) y verificaste que su SHA-256 coincide, elige **Más información** y luego **Ejecutar de todas formas**.
> En caso de no funcionar, abre **Propiedades** de `ROOMITY.exe` y selecciona **Desbloquear** si aparece esa casilla.

El ejecutable de Windows x64 incluye lo necesario para funcionar sin conexión a internet. Mantén abierta la consola durante la presentación y ciérrala para detener ROOMITY. En pantallas amplias, el botón **Pantalla completa** abre el mismo diseño de móvil con el marco de presentación.

## Abrir ROOMITY en iPhone

Abre la dirección de tu instalación en Safari e inicia sesión con la cuenta autorizada. En el menú **Compartir**, selecciona **Añadir a pantalla de inicio** y activa **Abrir como app web** para acceder desde el icono. [Guía de Apple](https://support.apple.com/es-es/guide/iphone/iphea86e5236/ios)

El ZIP de iPhone incluye el código de la revisión actualizada y las instrucciones para probarlo en un ordenador. [Descargar el código de ROOMITY para iPhone](https://github.com/AdrianGarciaLopez/Roomity_app/releases/download/v-E3.1/ROOMITY_iPhone_codigo.zip)

## Funcionalidades

| Área | Qué permite hacer |
| --- | --- |
| Inicio | Ver **PISO ACTIVO** seguido del nombre del piso, la próxima tarea, el saldo personal y la compra pendiente. |
| Pisos | Abrir **Mis pisos** desde el nombre del piso activo o desde **Mi perfil** para ver la lista y cambiar de piso. Crear un piso y unirse a uno existente tienen sus propios accesos. |
| Tareas | Crear y editar tareas, asignar responsable y fecha, y consultar las tareas realizadas agrupadas y filtradas por día. |
| Gastos y saldos | Registrar gastos, repartirlos entre integrantes y ver lo que queda pendiente por gasto y por persona. El estado se calcula a partir de los reembolsos y marca el retraso cuando han pasado cinco días. |
| Pagos y Bizum | Registrar pagos ya realizados o simular un Bizum. En **Gastos → Balances**, **Revertir** recalcula los saldos y conserva el pago como **Revertido** en el historial. |
| Lista de la compra | Añadir y marcar productos, crear un recordatorio de compra vinculado a tareas y marcar los productos como comprados al completar ese recordatorio. |
| Cuenta | Registrarse, editar el perfil, cambiar la contraseña y generar un código de recuperación. |

## Cómo está desarrollada

Windows sirve los mismos archivos **HTML, CSS y JavaScript** que la versión de iPhone y reutiliza sus reglas de negocio. El servidor local usa **Deno** y guarda la información en **SQLite**. En la edición de Windows, el navegador se conecta al servidor del mismo ordenador.

El navegador usa `GET /api/state` para consultar el estado de la cuenta y `POST /api/action` para guardar cambios. El servidor valida los datos y comprueba la pertenencia al piso antes de modificarlo. Los gastos se calculan en céntimos enteros para que la suma de las partes coincida con el importe original. Las contraseñas y los códigos de recuperación se guardan mediante hashes con sal y las sesiones usan una cookie `HttpOnly`.

| Ruta | Responsabilidad |
| --- | --- |
| [`static/`](static/) | Pantallas, estilos, logotipo e iconos. |
| [`src/domain.mjs`](src/domain.mjs) | Reglas de pisos, tareas, compras, gastos y pagos. |
| [`src/accounts.mjs`](src/accounts.mjs) | Cuentas, sesiones y recuperación. |
| [`src/worker.mjs`](src/worker.mjs) | API y persistencia de los cambios. |
| [`src/storage.mjs`](src/storage.mjs) | Base SQLite local e importación de datos anteriores. |
| [`server.mjs`](server.mjs) | Arranque local de ROOMITY en Windows. |
| [`compilar_exe.ps1`](compilar_exe.ps1) | Generación del ejecutable portátil para Windows. |
| [`tests/`](tests/) | Pruebas automáticas de la aplicación. |

## Ejecutar en Visual Studio

1. Instala **Deno 2.9 o posterior** si vas a editar y ejecutar el código fuente.
2. En Visual Studio, selecciona **Archivo → Abrir → Carpeta** y abre la carpeta que contiene `server.mjs`.
3. En la terminal de Visual Studio, ejecuta `deno task start`.
4. Abre la dirección que aparece en la consola. Pulsa **Acceder a la cuenta de demostración** o crea una cuenta nueva.

La base `.local/roomity-E3.sqlite`, situada junto al ejecutable o a `server.mjs`, se crea al iniciar ROOMITY y conserva los datos entre sesiones. El primer inicio importa los datos de las versiones anteriores si encuentra `.local/roomity.db` o `.local/roomity.sqlite` en esa misma carpeta. El PC guarda sus propios datos, separados de los de la edición en línea.

## Pruebas

```powershell
deno task test
```

Las pruebas comprueban cuentas, pisos con nombre, tareas realizadas, recordatorios de compra, estados de gastos, reversión de pagos, Bizum simulado y migración de las bases anteriores.

## Compilar el ejecutable

Desde PowerShell, con Deno disponible, ejecuta el script para generar `dist/ROOMITY.exe`.

```powershell
.\compilar_exe.ps1
```
