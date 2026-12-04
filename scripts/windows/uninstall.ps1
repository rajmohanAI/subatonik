# Removes the startup task and firewall rule. Your data in server\data and the Google Sheet are kept.
& "$PSScriptRoot\stop.ps1"
Unregister-ScheduledTask -TaskName 'Subatonik' -Confirm:$false -ErrorAction SilentlyContinue
Start-Process powershell -Verb RunAs -Wait -ArgumentList "-NoProfile -Command Remove-NetFirewallRule -DisplayName 'Subatonik' -ErrorAction SilentlyContinue"
Write-Host 'Subatonik will no longer start with Windows.'
