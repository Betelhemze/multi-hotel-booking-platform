$ErrorActionPreference = 'Stop'

$projectName = "grandstay-it-$([Guid]::NewGuid().ToString('N').Substring(0, 8))"
$composeFile = Join-Path $PSScriptRoot '..\docker-compose.integration.yml'
$composeArgs = @('compose', '-p', $projectName, '-f', $composeFile)
$started = $false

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
    if ($LASTEXITCODE -eq 0) { $healthy = $true; break }
    Start-Sleep -Seconds 3
  }
  if (-not $healthy) { throw 'The isolated GrandStay API did not become healthy within three minutes.' }

  Invoke-Compose -Arguments @('exec', '-T', 'api', 'npm', 'run', 'db:admin')
  Invoke-Compose -Arguments @('exec', '-T', 'api', 'npm', 'run', 'db:seed')
  Invoke-Compose -Arguments @('exec', '-T', 'api', 'npm', 'run', 'db:seed')
  try {
    Invoke-Compose -Arguments @('exec', '-T', 'api', 'npm', 'run', 'test:integration:runner')
  } catch {
    & docker @composeArgs logs api
    throw
  }

  $null = & docker @composeArgs exec -T api node -e "Promise.all(['http://127.0.0.1:4000/api/openapi.json','http://web/api/health','http://web/'].map(url => fetch(url))).then(async responses => { if (responses.some(response => !response.ok)) throw new Error(responses.map(response => response.status).join(',')); const page = await responses[2].text(); if (!page.includes('GrandStay')) throw new Error('Frontend HTML did not contain GrandStay'); console.log('OpenAPI, web proxy API, and frontend HTML checks passed.'); }).catch(error => { console.error(error); process.exit(1); })"
  if ($LASTEXITCODE -ne 0) { throw 'The isolated API, web proxy, or frontend check failed.' }
  Write-Output 'Isolated Compose startup, seed, integration workflows, API, and web frontend passed.'
} finally {
  if ($started) {
    Invoke-Compose -Arguments @('down', '--volumes', '--remove-orphans')
  }
}
