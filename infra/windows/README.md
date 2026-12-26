# Encender, suspender y apagar el PC desde Avyra

La pestaña **Sistema → PC** habla con el contenedor `pc-power` de la Raspberry. Encender usa
Wake-on-LAN; suspender y apagar van por SSH con una clave que en el PC sólo puede lanzar esas
acciones.

## 1. BIOS y router

- BIOS (*Advanced → APM* en placas ASUS): **ErP** deshabilitado y **Power On By PCI/PCIe** (o
  **PME Device**) habilitado.
- Opcional: *Restore AC Power Loss* en **Power On**, para que el PC arranque solo al volver la luz.
  Sin eso, tras un corte puede no responder hasta que se encienda a mano una vez.
- Router: reserva la IP del PC (DHCP). Encender usa la MAC, pero suspender y apagar usan la IP.

## 2. Clave en la Raspberry

```bash
cd ~/avyra/infra
sudo install -d -m 700 data/pc-power/ssh
sudo ssh-keygen -t ed25519 -N '' -C avyra-pc-power -f data/pc-power/ssh/id_ed25519
sudo cat data/pc-power/ssh/id_ed25519.pub   # copia esta línea al PC, en id_ed25519.pub
```

La clave privada no sale de la Raspberry.

## 3. PC

PowerShell **como administrador**, en esta carpeta:

```powershell
powershell -ExecutionPolicy Bypass -File .\setup-pc-power.ps1 -PiAddress <IP de la Pi> -PublicKeyFile .\id_ed25519.pub
```

Hazlo sentado delante del PC: puede cortar la red unos segundos. El script:

- instala OpenSSH Server y sólo deja entrar a la Raspberry, sin contraseñas ni consola;
- crea la cuenta `avyra-power`, sin permisos de administrador y oculta en el inicio de sesión;
- crea las tareas `\Avyra\Suspend`, `Shutdown` y `Cancel`, lo único que esa cuenta puede lanzar;
- hace que el PC no se suspenda solo y que sólo lo despierte el paquete mágico.

Se puede repetir. Si hay otro cortafuegos (el de un antivirus), permite en él el puerto 22 desde la
Raspberry. Para deshacerlo todo: `setup-pc-power.ps1 -Uninstall`.

## 4. Servicio en la Raspberry

El script termina con una línea que empieza por `avyra-pc`. Guárdala en la Raspberry:

```bash
echo '<línea avyra-pc …>' | sudo tee data/pc-power/ssh/known_hosts
```

Rellena `PC_MAC` y `PC_HOST` en `infra/.env` y arranca:

```bash
docker compose up -d --build pc-power
docker compose up -d app
```

Para probar la clave sin suspender nada (tiene que contestar `OK status`):

```bash
docker compose exec pc-power python3 -c "import os,server; server.run_ssh(server.Config.from_env(dict(os.environ)), 'status'); print('OK status')"
```

## 5. Sesiones de Claude Code

- En `~/.claude/settings.json` del PC, `"remoteControlAtStartup": true` conecta todas las sesiones.
  En una ya abierta, escribe `/rc`.
- **Suspender** conserva los chats: deja VS Code abierto. Al encender el PC, siguen en la app de
  Claude (*Code*) o en claude.ai/code, aunque la pantalla esté bloqueada.
- **Apagar** los cierra, y VS Code no se abre hasta que alguien inicia sesión en Windows.
- Quien entre en tu cuenta de Claude puede trabajar en el PC cuando esté encendido: activa la
  verificación en dos pasos en la cuenta con la que inicias sesión.
