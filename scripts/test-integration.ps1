$ErrorActionPreference = 'Stop'

$projectName = "grandstay-it-$([Guid]::NewGuid().ToString('N').Substring(0, 8))"
$composeFile = Join-Path $PSScriptRoot '..\docker-compose.integration.yml'
$composeArgs = @('compose', '-p', $projectName, '-f', $composeFile)
$started = $false
$environmentNames = @(
  'INTEGRATION_DB_PASSWORD',
  'INTEGRATION_JWT_SECRET',
  'INTEGRATION_ADMIN_PASSWORD',
  'INITIAL_ADMIN_EMAIL',
  'INITIAL_ADMIN_PASSWORD',
  'INITIAL_ADMIN_NAME',
  'PAYMENT_PROVIDER',
  'MOCK_PAYMENT_RESULT',
  'CHAPA_SECRET_KEY',
  'CHAPA_WEBHOOK_SECRET',
  'CHAPA_MODE',
  'FRONTEND_URL'
)
$previousEnvironment = @{}
foreach ($name in $environmentNames) {
  $previousEnvironment[$name] = [Environment]::GetEnvironmentVariable($name, 'Process')
}
$env:INTEGRATION_DB_PASSWORD = [Guid]::NewGuid().ToString('N') + [Guid]::NewGuid().ToString('N')
$env:INTEGRATION_JWT_SECRET = [Guid]::NewGuid().ToString('N') + [Guid]::NewGuid().ToString('N')
$env:INTEGRATION_ADMIN_PASSWORD = "Integration-$([Guid]::NewGuid().ToString('N'))"
$env:INITIAL_ADMIN_EMAIL = 'admin@grandstay.test'
$env:INITIAL_ADMIN_PASSWORD = $env:INTEGRATION_ADMIN_PASSWORD
$env:INITIAL_ADMIN_NAME = 'Integration Administrator'
$env:PAYMENT_PROVIDER = 'mock'
$env:MOCK_PAYMENT_RESULT = 'success'
$env:CHAPA_SECRET_KEY = ''
$env:CHAPA_WEBHOOK_SECRET = ''
$env:CHAPA_MODE = 'test'
$env:FRONTEND_URL = 'http://localhost:58080'

function Invoke-Compose {
  param([string[]]$Arguments)
  & docker @composeArgs @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "Docker Compose command failed with exit code $LASTEXITCODE"
  }
}

try {
  $started = $true
  Invoke-Compose -Arguments @('up', '--build', '--detach')
  $deadline = (Get-Date).AddMinutes(3)
  $healthy = $false
  while ((Get-Date) -lt $deadline) {
    $null = & docker @composeArgs exec -T api node -e "fetch('http://127.0.0.1:4000/api/health').then(response => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))" 2>$null
    $apiReady = $LASTEXITCODE -eq 0
    $null = & docker @composeArgs exec -T web wget -q -O /dev/null http://127.0.0.1/ 2>$null
    $webReady = $LASTEXITCODE -eq 0
    if ($apiReady -and $webReady) { $healthy = $true; break }
    Start-Sleep -Seconds 3
  }
  if (-not $healthy) {
    & docker @composeArgs ps
    & docker @composeArgs logs
    throw 'The isolated GrandStay API and web service did not become ready within three minutes.'
  }

  Invoke-Compose -Arguments @('exec', '-T', 'api', 'npm', 'run', 'db:admin')
  Invoke-Compose -Arguments @('exec', '-T', 'api', 'npm', 'run', 'db:seed')
  Invoke-Compose -Arguments @('exec', '-T', 'api', 'npm', 'run', 'db:seed')
  try {
    Invoke-Compose -Arguments @('exec', '-T', 'api', 'npm', 'run', 'test:integration:runner')
  } catch {
    & docker @composeArgs logs
    throw
  }

  $null = & docker @composeArgs exec -T api node -e "Promise.all(['http://127.0.0.1:4000/api/openapi.json','http://web/api/health','http://web/','http://web/hotels/integration-refresh-check'].map(url => fetch(url))).then(async responses => { if (responses.some(response => !response.ok)) throw new Error(responses.map(response => response.status).join(',')); const health = await responses[1].json(); if (health.status !== 'ok') throw new Error('API health did not return ok'); const [home, innerRoute] = await Promise.all([responses[2].text(), responses[3].text()]); if (!home.includes('GrandStay')) throw new Error('Frontend HTML did not contain GrandStay'); if (!innerRoute.includes('GrandStay')) throw new Error('Inner route refresh did not return the frontend application'); console.log('OpenAPI, API health status, frontend HTML, and inner-route refresh checks passed.'); }).catch(error => { console.error(error); process.exit(1); })"
  if ($LASTEXITCODE -ne 0) { throw 'The isolated API, web proxy, or frontend check failed.' }
  Invoke-Compose -Arguments @('ps')
  Invoke-Compose -Arguments @('logs', '--tail', '40')
  Write-Output 'Isolated Compose startup, seed, integration workflows, API, and web frontend passed.'
} finally {
  if ($started) {
    Invoke-Compose -Arguments @('down', '--volumes', '--remove-orphans')
  }
  foreach ($name in $environmentNames) {
    if ($null -eq $previousEnvironment[$name]) {
      Remove-Item "Env:$name" -ErrorAction SilentlyContinue
    } else {
      [Environment]::SetEnvironmentVariable($name, $previousEnvironment[$name], 'Process')
    }
  }
}
