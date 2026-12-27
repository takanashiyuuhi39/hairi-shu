# Run from PowerShell with Git, Python 3.11+, Node 22+ and npm.
param(
    [ValidateSet('0','10')][string]$LoginType = '10',
    [switch]$OAuthCheck,
    [switch]$UsePassword
)
$ErrorActionPreference = 'Stop'
$rev = 'f840fae039b52e7af8afa436fd1a2808eb20bc80'
$dir = Join-Path ([IO.Path]::GetTempPath()) "tensoul-$([guid]::NewGuid())"
$saved = @{}
foreach ($key in 'ACCESS_TOKEN','MJS_BASE','MJS_ACCOUNT','MJS_PASSWORD','PAIPU_URL','MJS_DEBUG','MJS_LOGIN_TYPE','MJS_OAUTH_CHECK','MJS_PYTHON') {
    $saved[$key] = [Environment]::GetEnvironmentVariable($key)
}
try {
    $env:ACCESS_TOKEN = $null
    $env:MJS_ACCOUNT = $null
    $env:MJS_PASSWORD = $null
    $venv = Join-Path (Split-Path $PSScriptRoot -Parent) '.venv'
    $env:MJS_PYTHON = Join-Path $venv 'Scripts\python.exe'
    if (!(Test-Path -LiteralPath $env:MJS_PYTHON)) {
        python -m venv $venv
        if ($LASTEXITCODE) { throw 'Python 3.11+ is required' }
    }
    & $env:MJS_PYTHON -m pip install --disable-pip-version-check -q UnityPy==1.25.4
    if ($LASTEXITCODE) { throw 'UnityPy installation failed' }
    git clone -q --no-checkout https://github.com/Equim-chan/tensoul.git $dir
    if ($LASTEXITCODE) { throw 'git clone failed' }
    git -C $dir checkout -q --detach $rev
    if ($LASTEXITCODE) { throw 'git checkout failed' }
    foreach ($name in 'package.json','package-lock.json','prepare.cjs','server.cjs','webgl_version.py') {
        Copy-Item -LiteralPath (Join-Path $PSScriptRoot $name) -Destination $dir
    }
    Push-Location $dir
    try {
        npm.cmd ci --omit=dev --ignore-scripts --no-fund --no-audit
        if ($LASTEXITCODE) { throw 'npm ci failed' }
        node prepare.cjs
        if ($LASTEXITCODE) { throw 'prepare failed' }
        $env:MJS_BASE = 'https://game.maj-soul.com/1'
        $env:PAIPU_URL = Read-Host 'CN replay URL'
        $env:MJS_DEBUG = '1'
        $env:MJS_LOGIN_TYPE = $LoginType
        $env:MJS_OAUTH_CHECK = [int]$OAuthCheck.IsPresent
        Write-Host "CN base=$env:MJS_BASE, Origin=https://game.maj-soul.com"
        if ($UsePassword) {
            Write-Host 'RPC: login (account/password)'
            $env:MJS_ACCOUNT = $saved['MJS_ACCOUNT']
            $env:MJS_PASSWORD = $saved['MJS_PASSWORD']
            if (!$env:MJS_ACCOUNT) { $env:MJS_ACCOUNT = Read-Host 'CN account' }
            if (!$env:MJS_PASSWORD) {
                $secret = Read-Host 'Password (hidden)' -AsSecureString
                $env:MJS_PASSWORD = [Net.NetworkCredential]::new('', $secret).Password
            }
            if (!$env:MJS_ACCOUNT -or !$env:MJS_PASSWORD) { throw 'Missing login credentials' }
        } else {
            Write-Host "RPC: oauth2Login type=$LoginType, oauth2Check=$OAuthCheck"
            if ($saved['ACCESS_TOKEN']) { $env:ACCESS_TOKEN = $saved['ACCESS_TOKEN'] }
            else {
                $secret = Read-Host 'ACCESS_TOKEN (hidden)' -AsSecureString
                $env:ACCESS_TOKEN = [Net.NetworkCredential]::new('', $secret).Password
            }
            $env:ACCESS_TOKEN = $env:ACCESS_TOKEN.Trim().Trim('"')
            if (!$env:ACCESS_TOKEN) { throw 'Missing ACCESS_TOKEN' }
        }
        node server.cjs --check
        if ($LASTEXITCODE) { throw 'Conversion failed' }
    } finally { Pop-Location }
} finally {
    foreach ($key in $saved.Keys) {
        [Environment]::SetEnvironmentVariable($key, $saved[$key])
    }
    if (Test-Path -LiteralPath $dir) {
        $target = (Resolve-Path -LiteralPath $dir).Path
        if ((Split-Path $target -Parent) -eq [IO.Path]::GetTempPath().TrimEnd('\') -and
            (Split-Path $target -Leaf) -match '^tensoul-[a-f0-9-]{36}$') {
            Remove-Item -LiteralPath $target -Recurse -Force
        }
    }
}
