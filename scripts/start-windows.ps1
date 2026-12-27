$ErrorActionPreference = "Stop"
if (-not (Test-Path ".env")) {
  Write-Host "Missing .env. Run .\scripts\setup-windows.ps1 first." -ForegroundColor Red
  exit 1
}
$node = (node --version 2>$null)
if (-not $node -or [int](($node -replace '^v','').Split('.')[0]) -lt 22) {
  Write-Host "Node.js 22 or later is required." -ForegroundColor Red
  exit 1
}
if (-not (Test-Path "node_modules")) {
  Write-Host "Dependencies missing. Run .\scripts\setup-windows.ps1 first." -ForegroundColor Yellow
  exit 1
}
Write-Host "Starting Twiggy Genie at http://localhost:3000" -ForegroundColor Cyan
npm.cmd run dev
