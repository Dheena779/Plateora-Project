param([string]$PackageDirectory='',[switch]$ReusePayload,[switch]$WizardOnly)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
function Get-PlateoraSha256([string] $LiteralPath) {
    $plateoraHashStream = [IO.File]::OpenRead($LiteralPath)
    $plateoraHashAlgorithm = [Security.Cryptography.SHA256]::Create()
    try { [BitConverter]::ToString($plateoraHashAlgorithm.ComputeHash($plateoraHashStream)).Replace('-', '') }
    finally { $plateoraHashStream.Dispose(); $plateoraHashAlgorithm.Dispose() }
}
$plateoraProjectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$plateoraVersion=(Get-Content -LiteralPath (Join-Path $plateoraProjectRoot 'package.json') -Raw | ConvertFrom-Json).version
if($plateoraVersion -notmatch '^\d+\.\d+\.\d+$'){throw 'Setup requires a three-part application release version.'}
$plateoraPayload = Join-Path $plateoraProjectRoot '.build-cache\installer-payload'
$plateoraUnpacked = Join-Path $plateoraProjectRoot 'release\win-unpacked'
if($PackageDirectory){$plateoraUnpacked=[IO.Path]::GetFullPath($PackageDirectory)}
$plateoraZip = Join-Path $plateoraPayload 'Plateora.zip'
$plateoraSetup = Join-Path $plateoraProjectRoot ('release\Plateora-Setup-'+$plateoraVersion+'-x64.exe')
if($WizardOnly){$plateoraSetup=Join-Path $plateoraProjectRoot '.build-cache\Plateora-Setup-UI-Preview.exe'}
New-Item -ItemType Directory -Path $plateoraPayload -Force | Out-Null
if(!$WizardOnly){
    if(!$ReusePayload){
        Copy-Item -LiteralPath (Join-Path $plateoraProjectRoot 'electron\assets\plateora.ico') -Destination (Join-Path $plateoraUnpacked 'plateora.ico') -Force
        if(Test-Path -LiteralPath $plateoraZip) {Remove-Item -LiteralPath $plateoraZip -Force}
        [IO.Compression.ZipFile]::CreateFromDirectory($plateoraUnpacked,$plateoraZip,[IO.Compression.CompressionLevel]::Optimal,$false)
    }else{
        if(!(Test-Path -LiteralPath $plateoraZip)){throw 'No cached application package is available.'}
        $plateoraPrevious=Get-Content -LiteralPath (Join-Path $plateoraPayload 'bundle.json') -Raw | ConvertFrom-Json
        if($plateoraPrevious.version -ne $plateoraVersion){throw 'The cached application payload belongs to another version. Build a fresh application package.'}
        if((Get-PlateoraSha256 $plateoraZip) -ine $plateoraPrevious.sha256){throw 'The cached application package no longer matches its checksum.'}
    }
    $plateoraArchive=[IO.Compression.ZipFile]::OpenRead($plateoraZip)
    try{$plateoraInstalledBytes=($plateoraArchive.Entries | Measure-Object -Property Length -Sum).Sum}finally{$plateoraArchive.Dispose()}
    @{sha256=(Get-PlateoraSha256 $plateoraZip);version=$plateoraVersion;packageBytes=(Get-Item -LiteralPath $plateoraZip).Length;installedBytes=$plateoraInstalledBytes} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $plateoraPayload 'bundle.json') -Encoding UTF8
}
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Install-Plateora.ps1') -Destination $plateoraPayload -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Uninstall-Plateora.ps1') -Destination $plateoraPayload -Force
Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'SetupPaths.ps1') -Destination $plateoraPayload -Force
$plateoraCompiler = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
$plateoraVersionSource=Join-Path $plateoraPayload 'SetupVersion.cs'
('using System.Reflection; [assembly: AssemblyVersion("'+$plateoraVersion+'.0")] [assembly: AssemblyFileVersion("'+$plateoraVersion+'.0")] internal static class SetupVersion { internal const string Value="'+$plateoraVersion+'"; }') | Set-Content -LiteralPath $plateoraVersionSource -Encoding UTF8
$plateoraVersionManifest=Join-Path $plateoraPayload 'WindowsSetup.manifest'
$plateoraManifestText=[IO.File]::ReadAllText((Join-Path $PSScriptRoot 'WindowsSetup.manifest')).Replace('version="0.2.0.0"',('version="'+$plateoraVersion+'.0"'))
[IO.File]::WriteAllText($plateoraVersionManifest,$plateoraManifestText)
if(-not (Test-Path -LiteralPath $plateoraCompiler)) {throw 'Windows .NET Framework 4 compiler is required to build setup.'}
$plateoraCompileArgs = @('/nologo','/target:winexe','/platform:x64','/optimize+',('/out:'+$plateoraSetup),('/win32icon:'+(Join-Path $plateoraProjectRoot 'electron\assets\plateora.ico')),('/win32manifest:'+$plateoraVersionManifest),'/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll','/reference:System.IO.Compression.dll','/reference:System.IO.Compression.FileSystem.dll')
if($WizardOnly){$plateoraCompileArgs+='/define:WIZARD_PREVIEW';$plateoraResources=@('bundle.json')}else{$plateoraResources=@('Plateora.zip','Install-Plateora.ps1','Uninstall-Plateora.ps1','SetupPaths.ps1','bundle.json')}
foreach($plateoraResource in $plateoraResources) {$plateoraCompileArgs += '/resource:'+(Join-Path $plateoraPayload $plateoraResource)+','+$plateoraResource}
$plateoraCompileArgs+='/resource:'+(Join-Path $plateoraProjectRoot 'electron\assets\plateora.ico')+',plateora.ico'
$plateoraCompileArgs += Join-Path $PSScriptRoot 'WindowsSetup.cs'
$plateoraCompileArgs += Join-Path $PSScriptRoot 'WindowsSetupWindow.cs'
$plateoraCompileArgs += $plateoraVersionSource
& $plateoraCompiler @plateoraCompileArgs
if($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $plateoraSetup)) {throw 'Windows setup compilation failed.'}
Get-Item -LiteralPath $plateoraSetup | Select-Object FullName,Length
[PSCustomObject]@{Path=$plateoraSetup;Algorithm='SHA256';Hash=(Get-PlateoraSha256 $plateoraSetup)}
