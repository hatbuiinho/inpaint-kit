$ErrorActionPreference = 'Stop'

try {
    $adobePath = 'Adobe\Adobe Desktop Common\RemoteComponents\UPI\UnifiedPluginInstallerAgent\UnifiedPluginInstallerAgent.exe'
    $upia = @($env:CommonProgramW6432, $env:CommonProgramFiles, ${env:CommonProgramFiles(x86)}) |
        Where-Object { $_ } | ForEach-Object { Join-Path $_ $adobePath } |
        Where-Object { Test-Path -LiteralPath $_ } | Select-Object -First 1
    if (!$upia) {
        throw 'Install Adobe Creative Cloud Desktop and Photoshop 25+ before running setup.'
    }
    $package = Join-Path $PSScriptRoot 'TTPQ AI Studio.ccx'
    $payload = Join-Path $PSScriptRoot 'payload'
    if (!(Test-Path -LiteralPath $package) -or !(Test-Path -LiteralPath $payload)) {
        throw 'Extract the entire installer ZIP before opening Setup.'
    }

    $install = Join-Path $env:LOCALAPPDATA 'TTPQ AI Studio'
    $runtime = Join-Path $install 'runtime'
    $node = Join-Path $runtime 'node.exe'
    $npm = Join-Path $runtime 'node_modules\npm\bin\npm-cli.js'
    New-Item -ItemType Directory -Path $install -Force | Out-Null

    if (!(Test-Path -LiteralPath $node) -or !(Test-Path -LiteralPath $npm)) {
        $architecture = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
        $nodeArch = switch ($architecture) { 'AMD64' { 'x64' } 'ARM64' { 'arm64' } default { throw 'Windows x64 or ARM64 is required.' } }
        $temp = Join-Path $env:TEMP ('TTPQ-setup-' + [guid]::NewGuid().ToString('N'))
        New-Item -ItemType Directory -Path $temp | Out-Null
        try {
            Write-Host 'Downloading Node.js and npm...'
            $distribution = 'https://nodejs.org/dist/latest-v22.x'
            $manifest = Invoke-WebRequest -UseBasicParsing -Uri "$distribution/SHASUMS256.txt"
            $archivePattern = '(?m)^([0-9a-fA-F]{64})\s+(node-v22\.\d+\.\d+-win-' + $nodeArch + '\.zip)\s*$'
            $archive = [regex]::Match($manifest.Content, $archivePattern)
            if (!$archive.Success) { throw 'Could not resolve the Node.js ZIP for this Windows architecture.' }
            $archiveName = $archive.Groups[2].Value
            $zip = Join-Path $temp $archiveName
            Invoke-WebRequest -UseBasicParsing -Uri "$distribution/$archiveName" -OutFile $zip
            if ((Get-FileHash -LiteralPath $zip -Algorithm SHA256).Hash -ne $archive.Groups[1].Value) {
                throw 'Node.js download failed its SHA-256 check.'
            }
            Expand-Archive -LiteralPath $zip -DestinationPath $temp
            $nodeFolder = Join-Path $temp ([IO.Path]::GetFileNameWithoutExtension($archiveName))
            New-Item -ItemType Directory -Path $runtime -Force | Out-Null
            Get-ChildItem -LiteralPath $nodeFolder | Copy-Item -Destination $runtime -Recurse -Force
        } finally {
            Remove-Item -LiteralPath $temp -Recurse -Force
        }
    }

    $env:Path = "$runtime;$env:Path"
    Get-ChildItem -LiteralPath $payload -File | Copy-Item -Destination $install -Force
    $launcher = Join-Path $install 'connector-launch.mjs'
    Write-Host 'Preparing Codex and ChatGPT sign-in...'
    & $node $npm exec --yes --package=@openai/codex@0.177.3 -- $node (Join-Path $install 'probe.mjs') login --open-browser
    if ($LASTEXITCODE -ne 0) { throw 'Codex setup or ChatGPT sign-in failed.' }

    Write-Host 'Installing the Photoshop panel. Confirm the Adobe dialog if shown.'
    $adobe = Start-Process -FilePath $upia -ArgumentList ('/install "' + $package + '"') -PassThru -Wait
    if ($adobe.ExitCode -ne 0) { throw "Adobe could not install the panel (UPIA code $($adobe.ExitCode))." }

    & $node $launcher --stop
    if ($LASTEXITCODE -ne 0) { throw 'Could not stop the previous Connector session.' }
    & $node $launcher
    if ($LASTEXITCODE -ne 0) { throw 'Could not start Connector. See connector.log in the connection folder.' }

    $shell = New-Object -ComObject WScript.Shell
    $desktop = [Environment]::GetFolderPath('DesktopDirectory')
    $shortcut = $shell.CreateShortcut((Join-Path $desktop 'TTPQ Connector.lnk'))
    $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
    $shortcut.Arguments = '"' + (Join-Path $install 'TTPQ Connector Windows.vbs') + '"'
    $shortcut.WorkingDirectory = $install
    $shortcut.Save()
    Write-Host 'Setup finished. In Photoshop, open Plugins > TTPQ AI Studio.'
    Write-Host 'Click Ket noi and select the connection folder printed above. This is a one-time Photoshop permission.'
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
