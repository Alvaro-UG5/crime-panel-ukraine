$securePassword = Read-Host 'Set the CRIME Panel admin password (12+ characters)' -AsSecureString
$passwordPointer = [IntPtr]::Zero
$passwordPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
try {
    $plainPassword = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($passwordPointer)
    if ($plainPassword.Length -lt 12) {
        throw 'Password must contain at least 12 characters.'
    }
    $env:CRIME_ADMIN_USER = 'Alvaro'
    $env:CRIME_ADMIN_PASSWORD = $plainPassword
    $env:CRIME_HOST = '127.0.0.1'
    node (Join-Path $PSScriptRoot 'server.mjs')
}
finally {
    if ($passwordPointer -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($passwordPointer)
    }
    Remove-Item Env:CRIME_ADMIN_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:CRIME_ADMIN_USER -ErrorAction SilentlyContinue
    Remove-Item Env:CRIME_HOST -ErrorAction SilentlyContinue
}

