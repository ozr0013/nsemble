<#
  Opens the Windows firewall for the nsemble server (and Ollama, if you run
  local models on this machine). Run once, as Administrator:

    powershell -ExecutionPolicy Bypass -File scripts\windows\firewall.ps1
#>
$ErrorActionPreference = "Stop"
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  Write-Error "Run this from an Administrator PowerShell."
}
$rules = @(
  @{ Name = "nsemble server (4000)"; Port = 4000 },
  @{ Name = "Ollama for nsemble (11434)"; Port = 11434 }
)
foreach ($r in $rules) {
  if (-not (Get-NetFirewallRule -DisplayName $r.Name -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName $r.Name -Direction Inbound -Protocol TCP -LocalPort $r.Port -Action Allow -Profile Private | Out-Null
    Write-Host "Opened TCP $($r.Port) on the Private network profile: $($r.Name)"
  } else {
    Write-Host "Already open: $($r.Name)"
  }
}
Write-Host "Only the Private profile is opened. Do not expose these ports to the public internet; use Tailscale for remote teammates."
