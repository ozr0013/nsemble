<#
  Runs the nsemble server on Windows (API + websockets + the built web UI).

    powershell -ExecutionPolicy Bypass -File scripts\windows\start.ps1 [-Build] [-Seed]

  -Build  rebuild the web UI and MCP bridge even if web\dist exists
  -Seed   re-run the demo seed (two users, one workspace, one agent token)
#>
param([switch]$Build, [switch]$Seed)
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..\..")

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Error "Node.js 22.13 or newer is required.  winget install OpenJS.NodeJS.LTS"
}
$major = [int](node -p "process.versions.node.split('.')[0]")
if ($major -lt 22) { Write-Error "Node 22+ is required, found $(node -v)" }

if (-not (Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
  $secret = -join ((1..48) | ForEach-Object { '{0:x}' -f (Get-Random -Maximum 16) })
  (Get-Content ".env") -replace 'JWT_SECRET=.*', "JWT_SECRET=`"$secret`"" | Set-Content ".env"
  Write-Host "Created .env with a fresh JWT_SECRET."
}

if (-not (Test-Path "node_modules")) { npm install }
if ($Seed -or -not (Test-Path "wam.db")) { npm run seed }
if ($Build -or -not (Test-Path "web\dist")) { npm run build }

$ip = Get-NetIPAddress -AddressFamily IPv4 |
  Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.InterfaceAlias -notmatch 'WSL|vEthernet|Loopback' } |
  Sort-Object InterfaceMetric | Select-Object -First 1 -ExpandProperty IPAddress
$port = if ($env:PORT) { $env:PORT } else { "4000" }

Write-Host ""
Write-Host "  nsemble server"
Write-Host "  web UI      http://${ip}:${port}"
Write-Host "  Mac app     use http://${ip}:${port} as the server URL"
Write-Host "  MCP bridge  WAM_URL=http://${ip}:${port}"
Write-Host ""
npm start
