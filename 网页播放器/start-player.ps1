$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    throw "Cannot find Node.js. Please install Node.js first."
}

$port = 8899
$existing = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
$serverScript = Join-Path $PSScriptRoot "server.js"
$addresses = Get-NetIPAddress -AddressFamily IPv4 |
    Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" } |
    Select-Object -ExpandProperty IPAddress

if ($existing) {
    $process = Get-CimInstance Win32_Process -Filter "ProcessId = $($existing.OwningProcess)" -ErrorAction SilentlyContinue
    $commandLine = [string]$process.CommandLine
    $isPlayerProcess = $process.Name -eq "node.exe" -and (
        $commandLine.Contains($serverScript) -or
        $commandLine -match '(^|\s|")server\.js($|\s|")'
    )
    if ($isPlayerProcess) {
        Write-Host "Closing previous player process on port $port..."
        Stop-Process -Id $existing.OwningProcess -Force
        Start-Sleep -Milliseconds 500
    } else {
        Write-Host "Port $port is already used by another program:"
        Write-Host $commandLine
        Write-Host ""
        Write-Host "Close that program first, then start the player again."
        Write-Host "Press any key to close this window."
        $null = $Host.UI.RawUI.ReadKey("NoEcho,IncludeKeyDown")
        exit 1
    }
}

Write-Host "Starting LAN video player..."
Write-Host "Keep this window open while watching on phone."
Write-Host "Close this window or press Ctrl+C to stop and release port $port."
Write-Host ""
node server.js
