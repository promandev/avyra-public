# Unico comando que puede lanzar la clave de la Raspberry (ForceCommand de sshd).
# Compara la peticion entera con una lista cerrada: nunca ejecuta lo que llega.
# Sin acentos a proposito: PowerShell 5.1 lee los .ps1 sin BOM como ANSI.
$ErrorActionPreference = 'Stop'
$action = [string]$env:SSH_ORIGINAL_COMMAND
$tasks = @{ suspend = 'Suspend'; shutdown = 'Shutdown'; cancel = 'Cancel' }

if ($action -ceq 'status') { 'OK status'; exit 0 }
if (@('suspend', 'shutdown', 'cancel') -cnotcontains $action) { 'DENIED'; exit 2 }

# Las tareas corren como SYSTEM: esta cuenta solo tiene permiso para lanzarlas.
& "$env:SystemRoot\System32\schtasks.exe" /run /tn "\Avyra\$($tasks[$action])" | Out-Null
if ($LASTEXITCODE -ne 0) { 'FAILED'; exit 3 }
"OK $action"
exit 0
