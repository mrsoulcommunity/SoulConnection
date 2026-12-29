# bin/ is not in git. The same official archives a release is built from, by
# checksum.
$ErrorActionPreference = 'Stop'
$sha = @{
  'Xray-windows-64.zip' = 'd004c39288ce9ada487c6f398c7c545f7d749e44bdfdd59dbc9f865afba4e1ad'
  'Xray-windows-32.zip' = '956a5ec00bce747c7936dc4ff7ac570df1c8030b0a4a8640f843488365084db3'
}
$arch = @{ 'Xray-windows-64.zip' = 'win-x64'; 'Xray-windows-32.zip' = 'win-ia32' }
foreach ($zip in $sha.Keys) {
  Invoke-WebRequest "https://github.com/XTLS/Xray-core/releases/download/v26.3.27/$zip" -OutFile $zip
  if ((Get-FileHash $zip -Algorithm SHA256).Hash -ne $sha[$zip]) { throw "$zip is not the official file" }
  Expand-Archive $zip "x-$zip"
  New-Item -ItemType Directory -Force "bin/$($arch[$zip])" | Out-Null
  Copy-Item "x-$zip/xray.exe", "x-$zip/wintun.dll" "bin/$($arch[$zip])"
}
Copy-Item x-Xray-windows-64.zip/geoip.dat, x-Xray-windows-64.zip/geosite.dat bin
