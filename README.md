# ROOMITY

ROOMITY es una aplicación web para organizar un piso compartido. Cada integrante puede consultar las tareas pendientes, registrar gastos, revisar los saldos y actualizar la lista de la compra. La interfaz se adapta al móvil y al ordenador.

## Abrir ROOMITY en Windows

1. Descarga [ROOMITY para Windows x64](https://github.com/AdrianGarciaLopez/Roomity_app/releases/download/v1.0.0/ROOMITY_Windows.zip) y descomprime el ZIP.
2. Haz doble clic en `ROOMITY.exe`. Se abrirá la aplicación en el navegador predeterminado.
3. Pulsa **Acceder a la cuenta de demostración** para ver el piso de ejemplo con tareas, gastos y productos.

El ejecutable incluye Python y funciona sin conexión a internet. Mantén abierta la consola durante la presentación y ciérrala para detener ROOMITY.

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

La interfaz está escrita en **HTML, CSS y JavaScript**. El servidor usa la biblioteca estándar de **Python** y guarda la información en una base de datos relacional **SQLite**. En la edición de Windows, el navegador se conecta al servidor en el mismo ordenador.

El navegador usa `GET /api/state` para consultar el estado de la cuenta y `POST /api/action` para guardar cambios. El servidor valida los datos y comprueba la pertenencia al piso antes de modificarlo. Los gastos se calculan en céntimos enteros para que la suma de las partes coincida con el importe original. Las contraseñas y los códigos de recuperación se guardan mediante hashes con sal y las sesiones usan una cookie `HttpOnly`.

| Ruta | Responsabilidad |
| --- | --- |
| [`static/`](static/) | Pantallas, estilos, logotipo e iconos. |
| [`server.py`](server.py) | Servidor HTTP, cuentas, lógica de ROOMITY y persistencia con SQLite. |
| [`migrate_local.py`](migrate_local.py) | Importación de los datos de la versión local anterior. |
| [`compilar_exe.ps1`](compilar_exe.ps1) | Generación del ejecutable portátil para Windows. |
| [`tests/`](tests/) | Pruebas automáticas de la aplicación. |

## Ejecutar en Visual Studio

1. Instala **Python 3.10 o posterior** y la carga de trabajo **Desarrollo de Python** en Visual Studio.
2. En Visual Studio, selecciona **Archivo → Abrir → Carpeta** y abre la carpeta que contiene `server.py`.
3. En el Explorador de soluciones, haz clic derecho en `server.py`, elige **Establecer como elemento de inicio** y pulsa **Ctrl+F5**. También puedes ejecutar `py server.py` desde la terminal de Visual Studio.
4. Abre la dirección que aparece en la consola. Pulsa **Acceder a la cuenta de demostración** o crea una cuenta nueva.

El código puede ejecutarse con la biblioteca estándar de Python. La base `.local/roomity.db`, situada junto al ejecutable o a `server.py`, se crea al iniciar ROOMITY y conserva los datos entre sesiones. En el primer inicio se importan los datos de la versión anterior si existe `.local/roomity.sqlite` en esa misma carpeta.

## Pruebas

```powershell
py -m unittest discover -s tests -v
```

Las pruebas comprueban el acceso y la recuperación de cuentas, los pisos compartidos, el reparto de gastos, las tareas y la persistencia de la lista de la compra.

## Compilar el ejecutable

Desde PowerShell, en un Windows x64 con Python x64, instala PyInstaller en el entorno de compilación y ejecuta el script del proyecto.

```powershell
py -m pip install PyInstaller
.\compilar_exe.ps1
```
