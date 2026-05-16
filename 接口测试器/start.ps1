$scriptFile = Get-Item -LiteralPath (Join-Path $PSScriptRoot "接口测试器.ps1") -ErrorAction SilentlyContinue

if ($null -eq $scriptFile) {
    throw "Cannot find tester script."
}

$script = Get-Content -Raw -Encoding UTF8 -LiteralPath $scriptFile.FullName
Invoke-Expression $script
