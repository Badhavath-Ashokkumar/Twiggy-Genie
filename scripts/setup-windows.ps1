$ErrorActionPreference = "Stop"
Write-Host "Twiggy Genie - Windows setup" -ForegroundColor Cyan
$node = (node --version 2>$null)
if (-not $node) {
  Write-Host "Node.js is not installed. Install Node.js 22 LTS from https://nodejs.org/ and reopen PowerShell." -ForegroundColor Red
  exit 1
}
$major = [int](($node -replace '^v','').Split('.')[0])
if ($major -lt 22) {
  Write-Host "Node.js 22 or later is required. Detected $node" -ForegroundColor Red
  exit 1
}
if (-not (Test-Path ".env")) {
  Copy-Item ".env.example" ".env"
  Write-Host "Created .env. Open it and paste your Gemini API key after LLM_API_KEY=." -ForegroundColor Yellow
} else {
  Write-Host ".env already exists; leaving it unchanged."
}
npm.cmd install
if ($LASTEXITCODE -ne 0) { throw "npm.cmd install failed. Check your internet connection and try again." }
Write-Host "`nSetup complete. Run .\scripts\start-windows.ps1" -ForegroundColor Green
