$ErrorActionPreference = 'Stop'
$plateoraOrigin = 'http://127.0.0.1:4178'
$plateoraProject = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path

try {
    try { $plateoraHealth = Invoke-RestMethod -Uri "$plateoraOrigin/api/health" -TimeoutSec 2 }
    catch { $plateoraHealth = $null }

    if ($plateoraHealth.restaurantLicenceOptions -ge 19) {
        exit 10
    }

    $plateoraListeners = @(Get-NetTCPConnection -LocalPort 4178 -State Listen -ErrorAction SilentlyContinue)
    if (!$plateoraListeners.Count -and !$plateoraHealth) {
        exit 0
    }
    $plateoraProcessIds = @($plateoraListeners.OwningProcess | Sort-Object -Unique)
    if (!$plateoraHealth.ok -or $plateoraProcessIds.Count -ne 1) {
        throw 'Port 4178 is in use. The Plateora server could not be identified safely.'
    }

    $plateoraServer = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$($plateoraProcessIds[0])"
    if ($plateoraServer.Name -ne 'node.exe' -or
        $plateoraServer.CommandLine -notmatch '(?:^|[\s"\\/])start-local-master\.mjs"?\s*$') {
        throw 'Port 4178 is in use. Its process does not match the Plateora launcher.'
    }

    $plateoraIndex = Get-Content -LiteralPath (Join-Path $plateoraProject 'dist\index.html') -Raw
    $plateoraServedIndex = (Invoke-WebRequest -Uri "$plateoraOrigin/" -UseBasicParsing -TimeoutSec 3).Content
    if ($plateoraIndex.Trim() -cne $plateoraServedIndex.Trim()) {
        throw 'The running server is using a different build. Close it before opening this project.'
    }
    & node (Join-Path $PSScriptRoot 'start-local-master.mjs') --check
    if ($LASTEXITCODE -ne 0) { throw 'The current Plateora project could not be started safely.' }

    $plateoraConfirmation = Read-Host 'Restart Plateora on port 4178 with this project and its existing database? [y/N]'
    if ($plateoraConfirmation -notmatch '^(?i:y|yes)$') { exit 10 }

    $plateoraCurrent = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$($plateoraProcessIds[0])"
    if (!$plateoraCurrent -or $plateoraCurrent.CreationDate -ne $plateoraServer.CreationDate -or
        $plateoraCurrent.CommandLine -cne $plateoraServer.CommandLine) {
        throw 'The listening process changed. Open the Plateora launcher again.'
    }
    $plateoraProcess = Get-Process -Id $plateoraProcessIds[0]
    $plateoraProcess | Stop-Process -ErrorAction Stop
    if (!$plateoraProcess.WaitForExit(5000)) { throw 'The previous server is still closing. Wait and try again.' }
    exit 0
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
