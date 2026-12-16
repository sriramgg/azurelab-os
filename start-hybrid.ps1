# Optional opt-in: activate real local Docker adapter behind a local portal password.
$ErrorActionPreference = "Stop"
$secure = Read-Host "Choose a local portal password (not an Azure password)" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
    $password = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    if ($password.Length -lt 8) { throw "Use a password of at least eight characters." }
    $env:AZURELAB_PASSWORD = $password
    $env:AZURELAB_ENABLE_DOCKER = "1"
    & "$PSScriptRoot\start-windows.bat"
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
    Remove-Item Env:AZURELAB_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:AZURELAB_ENABLE_DOCKER -ErrorAction SilentlyContinue
    $password = $null
}
