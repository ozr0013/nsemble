<#
  Runs the nsemble coordinator, a resident agent that keeps one workspace on
  one plan. Start the server first (start.ps1), or start both at logon; the
  coordinator waits for the server.

    powershell -ExecutionPolicy Bypass -File scripts\windows\coordinator.ps1 [-Token wam_...] [-Engine api|claude-code] [-Model qwen3:8b]

  Without -Token it reads WAM_AGENT_TOKEN from the environment or coordinator\.env.
  The api engine defaults to Ollama on this machine's GPU unless an API key is set.
#>
param([string]$Token, [string]$Engine, [string]$Model)
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..\..")

if (-not (Test-Path "node_modules")) { npm install }
if ($Token) { $env:WAM_AGENT_TOKEN = $Token }
if ($Engine) { $env:COORDINATOR_ENGINE = $Engine }
if ($Model) { $env:COORDINATOR_MODEL = $Model }
if (-not $env:WAM_URL) { $env:WAM_URL = "http://localhost:4000" }

if (-not $env:WAM_AGENT_TOKEN -and -not (Test-Path "coordinator\.env")) {
  Write-Error "Attach an agent named Coordinator in the workspace, then pass its token with -Token or put it in coordinator\.env."
}
npm run coordinator
