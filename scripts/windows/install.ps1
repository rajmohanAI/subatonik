# Subatonik installer for Windows 10/11.
# Run from PowerShell:  powershell -ExecutionPolicy Bypass -File scripts\windows\install.ps1
$ErrorActionPreference = 'Stop'
$Root   = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$Server = Join-Path $Root 'server'

Write-Host "`n  SUBATONIK setup`n" -ForegroundColor DarkYellow

# 1. Node.js
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host 'Node.js 20+ is required. Installing with winget...' -ForegroundColor Yellow
  winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
  $env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')
}
Write-Host "Node $(node -v)"

# 2. Dependencies
Push-Location $Server; npm install --omit=dev; Pop-Location

# 3. Config
$envFile = Join-Path $Server '.env'
if (-not (Test-Path $envFile)) { Copy-Item (Join-Path $Server '.env.example') $envFile; Write-Host "Created server\.env" }
New-Item -ItemType Directory -Force (Join-Path $Server 'credentials') | Out-Null
if (-not (Test-Path (Join-Path $Server 'credentials\service-account.json'))) {
  Write-Host "`nGoogle Sheets sync is OFF until you save the service-account key as server\credentials\service-account.json (see README, step 2)." -ForegroundColor Yellow
}

# 4. Start automatically when you sign in to Windows
$action   = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PSScriptRoot\start.ps1`" -Wake"
$trigger  = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit 0 -StartWhenAvailable
Register-ScheduledTask -TaskName 'Subatonik' -Action $action -Trigger $trigger -Settings $settings -Description 'Starts the Subatonik dashboard and morning briefing at sign-in' -Force | Out-Null
Write-Host 'Registered the "Subatonik" startup task.' -ForegroundColor Green

# 5. Let phones/watches on your private Wi-Fi reach the dashboard (needs admin once)
$fw = "New-NetFirewallRule -DisplayName 'Subatonik' -Direction Inbound -Protocol TCP -LocalPort 8080,8443 -Profile Private -Action Allow"
try { Start-Process powershell -Verb RunAs -Wait -ArgumentList "-NoProfile -Command `"Remove-NetFirewallRule -DisplayName 'Subatonik' -ErrorAction SilentlyContinue; $fw`"" ; Write-Host 'Firewall rule added (private networks only).' -ForegroundColor Green }
catch { Write-Host 'Skipped the firewall rule. Other devices may not connect until ports 8080/8443 are allowed.' -ForegroundColor Yellow }
Write-Host 'Make sure your network connection (Ethernet or Wi-Fi) is set to "Private": Settings > Network & internet > Ethernet or Wi-Fi > Network profile type.'

# 6. Launch now
& "$PSScriptRoot\start.ps1" -Wake
