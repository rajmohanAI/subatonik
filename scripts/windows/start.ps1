# Starts the Subatonik server (hidden) if it isn't running, then opens the dashboard as an app window.
param([switch]$Wake, [switch]$NoWindow)
$Root   = Resolve-Path (Join-Path $PSScriptRoot '..\..')
$Server = Join-Path $Root 'server'
$Port   = 8080
$envFile = Join-Path $Server '.env'
if (Test-Path $envFile) { $m = Select-String -Path $envFile -Pattern '^\s*PORT\s*=\s*(\d+)' ; if ($m) { $Port = [int]$m.Matches[0].Groups[1].Value } }
$Url = "http://localhost:$Port"

function Test-Up { try { Invoke-RestMethod "$Url/api/briefing" -TimeoutSec 2 | Out-Null; $true } catch { $false } }

if (-not (Test-Up)) {
  New-Item -ItemType Directory -Force (Join-Path $Server 'data') | Out-Null
  Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', 'node --disable-warning=ExperimentalWarning src\index.js >> data\server.log 2>&1' -WorkingDirectory $Server -WindowStyle Hidden
  for ($i = 0; $i -lt 40 -and -not (Test-Up); $i++) { Start-Sleep -Milliseconds 500 }
}
if ($NoWindow) { return }

$page = if ($Wake) { "$Url/?wake=1" } else { $Url }
$browsers = @(
  "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
  "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
  "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
  "$env:LocalAppData\Google\Chrome\Application\chrome.exe"
) | Where-Object { $_ -and (Test-Path $_) }

if ($browsers) {
  # App window (no tabs/address bar); autoplay flag lets the morning briefing speak without a click.
  Start-Process $browsers[0] -ArgumentList "--app=$page", '--autoplay-policy=no-user-gesture-required', '--start-maximized'
} else {
  Start-Process $page
  if ($Wake) {
    try { Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
          $s.Speak((Invoke-RestMethod "$Url/api/briefing").speech) } catch {}
  }
}
