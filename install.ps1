# Installs the latest Keiroid release on Windows:   irm https://raw.githubusercontent.com/KumarRoushan9234/keirol-br/main/install.ps1 | iex
# It downloads the installer from the GitHub release, checks it against SHA256SUMS.txt, and starts it. The installer asks where to install.
# KEIROID_REPO=owner/name installs from another repository (a fork).
$ErrorActionPreference = 'Stop'
$repo = if ($env:KEIROID_REPO) { $env:KEIROID_REPO } else { 'KumarRoushan9234/keirol-br' }
$headers = @{ 'User-Agent' = 'keiroid-install' }

$release = Invoke-RestMethod "https://api.github.com/repos/$repo/releases/latest" -Headers $headers
$installer = $release.assets | Where-Object { $_.name -like 'Keiroid-Setup-*.exe' } | Select-Object -First 1
$sums = $release.assets | Where-Object { $_.name -eq 'SHA256SUMS.txt' } | Select-Object -First 1
if (-not $installer) { throw "No Windows installer in the latest release of $repo." }
if (-not $sums) { throw 'The release has no SHA256SUMS.txt, so the download cannot be checked. Not installing.' }

$folder = Join-Path ([IO.Path]::GetTempPath()) ('keiroid-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $folder | Out-Null
$file = Join-Path $folder $installer.name
Write-Host "Downloading $($installer.name) ($([math]::Round($installer.size / 1MB)) MB)"
Invoke-WebRequest $installer.browser_download_url -OutFile $file -Headers $headers

$expected = ((Invoke-RestMethod $sums.browser_download_url -Headers $headers) -split "`n" |
  Where-Object { $_ -match [regex]::Escape($installer.name) + '\s*$' } | Select-Object -First 1) -split '\s+' | Select-Object -First 1
$actual = (Get-FileHash $file -Algorithm SHA256).Hash.ToLower()
if (-not $expected -or $actual -ne $expected.ToLower()) { Remove-Item $folder -Recurse -Force; throw "The download does not match SHA256SUMS.txt (got $actual). Not installing." }
Write-Host "Checksum matches. Starting the installer ($($release.tag_name))."
Start-Process $file -Wait
Remove-Item $folder -Recurse -Force -ErrorAction SilentlyContinue
