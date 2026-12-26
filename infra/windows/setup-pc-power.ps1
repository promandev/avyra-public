<#
Prepara este PC para que la Raspberry pueda suspenderlo, apagarlo y despertarlo.
Ver README.md. Ejecutar como administrador:

  .\setup-pc-power.ps1 -PiAddress <IP de la Pi> -PublicKeyFile .\id_ed25519.pub
  .\setup-pc-power.ps1 -Uninstall

Se puede repetir: deja siempre el mismo estado. Los valores que habia antes se
guardan la primera vez en C:\ProgramData\Avyra\state.json y -Uninstall los repone.
Sin acentos a proposito: PowerShell 5.1 lee los .ps1 sin BOM como ANSI.
#>
[CmdletBinding(DefaultParameterSetName = 'Install')]
param(
  [Parameter(Mandatory, ParameterSetName = 'Install')][ValidatePattern('^\d{1,3}(\.\d{1,3}){3}$')][string]$PiAddress,
  [Parameter(Mandatory, ParameterSetName = 'Install')][string]$PublicKeyFile,
  [Parameter(ParameterSetName = 'Install')][string]$Adapter = 'Ethernet',
  [Parameter(Mandatory, ParameterSetName = 'Uninstall')][switch]$Uninstall
)
$ErrorActionPreference = 'Stop'

$User = 'avyra-power'
$Dir = "$env:ProgramData\Avyra"
$StateFile = "$Dir\state.json"
$SshDir = "$env:ProgramData\ssh"
$SshdConfig = "$SshDir\sshd_config"
$KeysFile = "$SshDir\avyra_power_keys"
$Rule = 'Avyra-SSH-In'
$HiddenUsers = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon\SpecialAccounts\UserList'
$Unattended = '7bc4a2f9-d8fc-4469-b07b-33eb785aaca0'
$Capability = 'OpenSSH.Server~~~~0.0.1.0'

$me = New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Ejecuta este script como administrador.' }

function Invoke-Native([string]$Exe, [string[]]$Arguments) {
  & $Exe @Arguments | Out-Null
  if ($LASTEXITCODE -ne 0) { throw "$Exe $Arguments : codigo $LASTEXITCODE" }
}

function Get-IdleSleep {
  # Las dos ultimas cifras hexadecimales son corriente alterna y bateria.
  $hex = powercfg /q SCHEME_CURRENT SUB_SLEEP STANDBYIDLE | Select-String '0x[0-9a-f]{8}' | ForEach-Object { $_.Matches[0].Value }
  [Convert]::ToInt32($hex[-2], 16)
}

function Get-UnattendedSleep {
  $schemes = 'HKLM:\SYSTEM\CurrentControlSet\Control\Power\User\PowerSchemes'
  $active = (Get-ItemProperty $schemes).ActivePowerScheme
  $item = Get-ItemProperty "$schemes\$active\238c9fa8-0aad-41ed-83f4-97be242c8f20\$Unattended" -ErrorAction SilentlyContinue
  # Sin valor propio, Windows usa 2 minutos.
  if ($item -and $null -ne $item.ACSettingIndex) { [int]$item.ACSettingIndex } else { 120 }
}

function Set-Sleep([int]$Idle, [int]$AfterWake) {
  Invoke-Native powercfg @('/setacvalueindex', 'SCHEME_CURRENT', 'SUB_SLEEP', 'STANDBYIDLE', "$Idle")
  Invoke-Native powercfg @('/setacvalueindex', 'SCHEME_CURRENT', 'SUB_SLEEP', $Unattended, "$AfterWake")
  Invoke-Native powercfg @('/setactive', 'SCHEME_CURRENT')
}

function Get-Wake([string]$Name, [string]$Keyword) {
  [string](Get-NetAdapterAdvancedProperty -Name $Name -RegistryKeyword $Keyword).RegistryValue[0]
}

function Set-Wake([string]$Name, [string]$Keyword, [string]$Value) {
  # Solo si cambia: escribirlo reinicia la tarjeta y corta la red unos segundos.
  if ((Get-Wake $Name $Keyword) -ne $Value) { Set-NetAdapterAdvancedProperty -Name $Name -RegistryKeyword $Keyword -RegistryValue $Value }
}

function Write-Ascii([string]$Path, [string[]]$Lines) {
  [IO.File]::WriteAllText($Path, ($Lines -join "`r`n") + "`r`n", [Text.Encoding]::ASCII)
}

function Set-AdminOnlyAcl([string]$Path, [string]$ReaderSid) {
  $grants = @('*S-1-5-18:F', '*S-1-5-32-544:F')
  if ($ReaderSid) { $grants += "*${ReaderSid}:RX" }
  Invoke-Native icacls (@($Path, '/inheritance:r', '/grant:r') + $grants)
}

function Remove-PowerTasks {
  Get-ScheduledTask -TaskPath '\Avyra\' -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$false
}

if ($Uninstall) {
  if (-not (Test-Path $StateFile)) { throw "No existe ${StateFile}: no hay nada que deshacer." }
  $state = Get-Content $StateFile -Raw | ConvertFrom-Json
  Stop-Service sshd -ErrorAction SilentlyContinue
  Remove-PowerTasks
  Remove-NetFirewallRule -Name $Rule -ErrorAction SilentlyContinue
  if (Get-LocalUser $User -ErrorAction SilentlyContinue) { Remove-LocalUser $User }
  Remove-ItemProperty $HiddenUsers -Name $User -ErrorAction SilentlyContinue
  Remove-Item $KeysFile -Force -ErrorAction SilentlyContinue
  if (Test-Path "$SshdConfig.before-avyra") { Move-Item "$SshdConfig.before-avyra" $SshdConfig -Force }
  if ($state.SshdWasInstalled) {
    if ($state.DefaultRuleEnabled) { Enable-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue }
    Set-Service sshd -StartupType $state.SshdStartType
    if ($state.SshdWasRunning) { Start-Service sshd }
  } else {
    Remove-WindowsCapability -Online -Name $Capability | Out-Null
  }
  Set-Sleep $state.IdleSleep $state.UnattendedSleep
  Set-Wake $state.Adapter '*WakeOnMagicPacket' $state.WakeOnMagicPacket
  Set-Wake $state.Adapter '*WakeOnPattern' $state.WakeOnPattern
  Remove-Item $Dir -Recurse -Force
  'Deshecho.'
  return
}

$publicKey = (Get-Content $PublicKeyFile -Raw).Trim()
if ($publicKey -notmatch '^ssh-ed25519 [A-Za-z0-9+/=]+( [^\r\n]*)?$') { throw "$PublicKeyFile no es una clave publica ed25519." }
$keyBody = ($publicKey -split ' ')[0..1] -join ' '

# --- Estado previo (solo la primera vez) -------------------------------------
$service = Get-Service sshd -ErrorAction SilentlyContinue
if (-not (Test-Path $StateFile)) {
  $defaultRule = Get-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue
  $state = [ordered]@{
    SshdWasInstalled   = [bool]$service
    SshdWasRunning     = [bool]($service -and $service.Status -eq 'Running')
    SshdStartType      = if ($service) { [string]$service.StartType } else { 'Manual' }
    DefaultRuleEnabled = [bool]($defaultRule -and $defaultRule.Enabled -eq 'True')
    IdleSleep          = Get-IdleSleep
    UnattendedSleep    = Get-UnattendedSleep
    Adapter            = $Adapter
    WakeOnMagicPacket  = Get-Wake $Adapter '*WakeOnMagicPacket'
    WakeOnPattern      = Get-Wake $Adapter '*WakeOnPattern'
  }
  New-Item -ItemType Directory -Force $Dir | Out-Null
  Write-Ascii $StateFile @($state | ConvertTo-Json)
}

# --- OpenSSH Server ----------------------------------------------------------
if (-not $service) {
  'Instalando OpenSSH Server (puede tardar unos minutos)...'
  Add-WindowsCapability -Online -Name $Capability | Out-Null
}
# La instalacion abre el puerto a toda la red: se cierra antes de arrancar nada.
Disable-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue
Remove-NetFirewallRule -Name $Rule -ErrorAction SilentlyContinue
New-NetFirewallRule -Name $Rule -DisplayName 'Avyra: SSH desde la Raspberry' -Direction Inbound -Action Allow `
  -Protocol TCP -LocalPort 22 -RemoteAddress $PiAddress -Profile Any | Out-Null

# --- Cuenta dedicada ---------------------------------------------------------
if (-not (Get-LocalUser $User -ErrorAction SilentlyContinue)) {
  # Contrasena al azar que no se guarda: solo se entra con la clave.
  $bytes = New-Object byte[] 48
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create(); $rng.GetBytes($bytes); $rng.Dispose()
  $password = ConvertTo-SecureString ('aA1!' + [Convert]::ToBase64String($bytes)) -AsPlainText -Force
  New-LocalUser $User -Password $password -PasswordNeverExpires -UserMayNotChangePassword `
    -Description 'Avyra: solo suspender y apagar' | Out-Null
}
$sid = (Get-LocalUser $User).SID.Value
# Por SID: el grupo se llama "Usuarios" en un Windows en espanol.
if (-not (Get-LocalGroupMember -SID 'S-1-5-32-545' | Where-Object { $_.SID.Value -eq $sid })) {
  Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $User
}
if (-not (Test-Path $HiddenUsers)) { New-Item $HiddenUsers -Force | Out-Null }
Set-ItemProperty $HiddenUsers -Name $User -Value 0 -Type DWord

# --- Script y tareas ---------------------------------------------------------
Copy-Item "$PSScriptRoot\pc-power.ps1" "$Dir\pc-power.ps1" -Force
Set-AdminOnlyAcl $StateFile $null
Set-AdminOnlyAcl "$Dir\pc-power.ps1" $sid
Invoke-Native icacls @($Dir, '/inheritance:r', '/grant:r', '*S-1-5-18:(OI)(CI)F', '*S-1-5-32-544:(OI)(CI)F', "*${sid}:RX")

$suspend = 'Start-Sleep 3; Add-Type -AssemblyName System.Windows.Forms; ' +
  "[void][Windows.Forms.Application]::SetSuspendState('Suspend', `$false, `$false)"
$ps = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$sd = "$env:SystemRoot\System32\shutdown.exe"
$tasks = @(
  @('Suspend', $ps, "-NoProfile -NonInteractive -Command `"$suspend`""),
  @('Shutdown', $sd, '/s /t 60 /d p:0:0 /c "Apagado pedido desde Avyra. Puedes cancelarlo desde la app o con: shutdown /a"'),
  @('Cancel', $sd, '/a')
)
Remove-PowerTasks
$scheduler = New-Object -ComObject Schedule.Service
$scheduler.Connect()
$root = $scheduler.GetFolder('\')
try { $folder = $root.GetFolder('Avyra') } catch { $folder = $root.CreateFolder('Avyra') }
foreach ($t in $tasks) {
  $def = $scheduler.NewTask(0)
  $def.Settings.DisallowStartIfOnBatteries = $false
  $def.Settings.StopIfGoingOnBatteries = $false
  $def.Settings.ExecutionTimeLimit = 'PT5M'
  $def.Principal.UserId = 'S-1-5-18'
  $exec = $def.Actions.Create(0)
  $exec.Path = $t[1]
  $exec.Arguments = $t[2]
  # La cuenta puede leer y lanzar la tarea, no cambiarla. 6 = crear o actualizar, 5 = cuenta de servicio.
  [void]$folder.RegisterTaskDefinition($t[0], $def, 6, 'S-1-5-18', $null, 5, "D:P(A;;FA;;;BA)(A;;FA;;;SY)(A;;GRGX;;;$sid)")
}

# --- sshd --------------------------------------------------------------------
if (-not (Test-Path $SshdConfig)) {
  # El primer arranque crea la carpeta, las claves del equipo y la configuracion.
  Start-Service sshd
  Stop-Service sshd
}
if (-not (Test-Path "$SshdConfig.before-avyra")) { Copy-Item $SshdConfig "$SshdConfig.before-avyra" }
$config = @(
  '# Escrito por setup-pc-power.ps1: se sobrescribe al repetirlo.'
  'Port 22'
  'AddressFamily inet'
  "AllowUsers $User"
  'PubkeyAuthentication yes'
  'PasswordAuthentication no'
  'KbdInteractiveAuthentication no'
  'AuthorizedKeysFile __PROGRAMDATA__/ssh/avyra_power_keys'
  'DisableForwarding yes'
  'PermitTTY no'
  'PermitUserEnvironment no'
  "ForceCommand $ps -NoProfile -NonInteractive -ExecutionPolicy Bypass -File $Dir\pc-power.ps1"
)
Write-Ascii $KeysFile @("restrict $keyBody avyra-pc-power")
Set-AdminOnlyAcl $KeysFile $null
$sshd = "$env:SystemRoot\System32\OpenSSH\sshd.exe"
# Las versiones nuevas castigan las conexiones sin autenticar, que es como la Pi
# mira si el PC esta encendido. Las viejas no conocen la opcion y no arrancarian.
$penalties = $config + 'PerSourcePenalties no'
Write-Ascii $SshdConfig $penalties
# En 5.1, con 'Stop', la salida de error de un programa cuenta como excepcion.
$ErrorActionPreference = 'Continue'
& $sshd -t 2>$null
$valid = $LASTEXITCODE -eq 0
if (-not $valid) {
  Write-Ascii $SshdConfig $config
  & $sshd -t 2>$null
  $valid = $LASTEXITCODE -eq 0
}
$ErrorActionPreference = 'Stop'
if (-not $valid) {
  Copy-Item "$SshdConfig.before-avyra" $SshdConfig -Force
  Stop-Service sshd -ErrorAction SilentlyContinue
  throw 'sshd no acepta la configuracion: se ha repuesto la anterior y el servicio queda parado.'
}
Set-Service sshd -StartupType Automatic
Restart-Service sshd

# --- Suspension y tarjeta de red ----------------------------------------------
# Sin esto Windows vuelve a suspenderse a los 2 minutos de un encendido remoto.
Set-Sleep 0 0
# Solo el paquete magico: con "pattern match", mirar el estado despertaria al PC.
Set-Wake $Adapter '*WakeOnMagicPacket' '1'
Set-Wake $Adapter '*WakeOnPattern' '0'

$hostKey = ((Get-Content "$SshDir\ssh_host_ed25519_key.pub" -Raw).Trim() -split ' ')[0..1] -join ' '
"`nListo. Linea para known_hosts en la Raspberry:`n"
"avyra-pc $hostKey"
