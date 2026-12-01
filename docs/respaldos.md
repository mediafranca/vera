# Respaldos de Vera

La base viva `data/vera.sqlite` no se copia directamente. `npm run backup:data`
usa la API de backup en línea de SQLite, comprueba la integridad de la copia y
la entrega a un repositorio cifrado de restic. La misma ejecución captura el
almacén `objects/`, que contiene los binarios referidos por el grafo y también
forma parte del corpus portable. Restic fragmenta y deduplica ambos snapshots:
las ejecuciones posteriores conservan los bloques nuevos o cambiados en vez de
añadir otra copia completa.

En Alexei el repositorio está fuera del proyecto, en
`~/.local/share/vera-backups/restic`, y su contraseña está cifrada como
credencial de usuario `~/.openclaw/credentials/vera-restic.cred`. Ninguno de los
dos se versiona. La retención automática conserva siete diarios, cuatro
semanales y seis mensuales.

El temporizador de usuario `vera-backup.timer` ejecuta el respaldo cada día. Se
puede comprobar con:

```sh
systemctl --user status vera-backup.timer
journalctl --user -u vera-backup.service
```

El repositorio local protege contra errores humanos. Una segunda tarea,
`vera-backup-andrei.timer`, replica esos snapshots a un repositorio Restic
cifrado en Andrei mediante SFTP sobre Tailscale. La réplica tiene límites de
CPU, memoria, E/S y ancho de banda, y su fallo no invalida el respaldo local.

```sh
systemctl --user status vera-backup-andrei.timer
journalctl --user -u vera-backup-andrei.service
```

El repositorio remoto vive en `~/Backups/vera-restic` de Andrei. Replica tanto
la SQLite (`vera-sqlite`) como el almacén binario (`vera-objects`) y usa la misma
credencial cifrada de Restic conservada en Alexei; ni la contraseña ni la base
descifrada se almacenan en el portátil remoto. La retención replica la política
local: siete diarios, cuatro semanales y seis mensuales.

Los snapshots etiquetados `pre-exposure-compaction` son puntos de recuperación
manuales y quedan fuera de la poda temporal ordinaria.

## Paquete offline de recuperación local

El respaldo conserva el corpus; el paquete offline conserva una vía soberana
para volver a registrar al dueño si se pierden todos sus dispositivos. Se crea
desde la máquina que custodia la SQLite y se escribe con permisos `0600`:

```sh
npm run owner:create-recovery-kit -- /ruta/vera.sqlite /ruta/externa/recuperacion.json
```

Vera almacena sólo el digest del secreto y una huella breve. El archivo debe
salir del equipo —papel, memoria cifrada u otro soporte bajo custodia del dueño—
y no se adjunta a Git, al respaldo de Vera ni a mensajería. Crear otro paquete
revoca el anterior.

El canje ocurre también fuera de HTTP, desde la máquina que abre el corpus:

```sh
npm run owner:recover-from-kit -- /ruta/vera.sqlite /ruta/externa/recuperacion.json
```

Consumirlo revoca passkeys y sesiones activas, invalida el paquete y emite una
matrícula breve para registrar otra passkey del mismo participante. Autoría,
roles, agentes y permisos permanecen intactos.


## Raíz humana portable

La raíz portable es otro objeto y usa otro formato: no reemplaza ni reinterpreta
el kit local anterior. Se crea una vez y puede adoptarse en otra Vera para
vincular dos participantes locales con la misma persona sin copiar sus
identificadores ni sus permisos:

```sh
npm run identity:create-portable-root -- /ruta/vera.sqlite /ruta/externa/raiz-portable.json
npm run identity:import-portable-root -- /ruta/otra-vera.sqlite /ruta/externa/raiz-portable.json
```

El paquete contiene la prueba privada y debe permanecer fuera de Vera. SQLite
conserva sólo la clave pública, una huella y el vínculo local. Si existe al menos
un dispositivo activo, importar o crear el paquete abre una intención de quince
minutos que se aprueba en **Mi perfil** desde una sesión ligada a ese dispositivo.
Si se perdieron todos los dispositivos, la vía local activa la raíz directamente
para evitar un bloqueo irrecuperable. La futura presentación entre Veras será
opaca y distinta por pareja; la huella local nunca funcionará como identificador
público global.
