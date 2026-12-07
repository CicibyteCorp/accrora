# Demo hesabı rastgele bir parolayla kurar ve parolayı panoya koyar; ekrana veya dosyaya yazılmaz.
$ErrorActionPreference = 'Stop'
$chars = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
$bytes = New-Object byte[] 16
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$password = -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
$password | ssh doku bash accrora/mobile/release/scripts/mobile/demo-account.sh
if ($LASTEXITCODE -ne 0) { Write-Host 'Hesap kurulamadı; pano değiştirilmedi.' -ForegroundColor Red; exit 1 }
Set-Clipboard -Value $password
Write-Host ''
Write-Host 'Hazır. Play formunda:'
Write-Host '  E-posta : play-review@cicibyte.com'
Write-Host '  Şifre   : Ctrl+V (panoda)'
