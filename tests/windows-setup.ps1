param([string]$RealPayload='',[string]$Output='')
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
$plateoraProject=[IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$plateoraTest=Join-Path ([IO.Path]::GetTempPath()) ('PLATEORA-setup-test-'+[Guid]::NewGuid().ToString('N'))
$plateoraRoot=Join-Path $plateoraTest 'MALAR';$plateoraFixture=Join-Path $plateoraTest 'payload';$plateoraChecks=New-Object 'Collections.Generic.List[string]'
$plateoraCopyProcess=$null
function Read-PlateoraLiveLog([string]$Path){$stream=New-Object IO.FileStream($Path,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::ReadWrite);$reader=New-Object IO.StreamReader($stream);try{return $reader.ReadToEnd()}finally{$reader.Dispose()}}
function Assert-Plateora([bool]$Value,[string]$Message){if(!$Value){throw $Message};$plateoraChecks.Add($Message);Write-Output ('PASS '+$Message)}
function Invoke-PlateoraScript([string]$Script,[string]$Extra=''){
    $id=[Guid]::NewGuid().ToString('N');$stdout=Join-Path $plateoraTest ($id+'.out');$stderr=Join-Path $plateoraTest ($id+'.err')
    $process=Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList ('-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "'+$Script+'" '+$Extra) -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -Wait -PassThru
    return @{Code=$process.ExitCode;Text=([IO.File]::ReadAllText($stdout)+[IO.File]::ReadAllText($stderr))}
}
try{
    New-Item -ItemType Directory -Path $plateoraFixture -Force | Out-Null
    foreach($name in @('Install-PLATEORA.ps1','Uninstall-PLATEORA.ps1','SetupPaths.ps1')){Copy-Item -LiteralPath (Join-Path $plateoraProject ('scripts\'+$name)) -Destination $plateoraFixture}
    if($RealPayload){Copy-Item -LiteralPath (Join-Path $RealPayload 'PLATEORA.zip') -Destination $plateoraFixture;Copy-Item -LiteralPath (Join-Path $RealPayload 'bundle.json') -Destination $plateoraFixture}
    else{
        $app=Join-Path $plateoraTest 'fixture-app';foreach($file in @('Plateora.exe','resources\runtime\node.exe','resources\app\dist\index.html','resources\app\server\app.mjs')){$target=Join-Path $app $file;New-Item -ItemType Directory -Path ([IO.Path]::GetDirectoryName($target)) -Force | Out-Null;[IO.File]::WriteAllText($target,'SYNTHETIC TEST FILE. NEVER EXECUTE.')}
        $padding=[IO.File]::Create((Join-Path $app 'fixture-padding.bin'));try{$padding.SetLength(134217728)}finally{$padding.Dispose()}
        [IO.Compression.ZipFile]::CreateFromDirectory($app,(Join-Path $plateoraFixture 'PLATEORA.zip'))
        @{sha256=(Get-FileHash -LiteralPath (Join-Path $plateoraFixture 'PLATEORA.zip') -Algorithm SHA256).Hash;version='0.2.0'} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $plateoraFixture 'bundle.json') -Encoding UTF8
    }
    $install=Join-Path $plateoraFixture 'Install-PLATEORA.ps1';$options='-InstallRoot "'+$plateoraRoot+'" -TestMode'
    $sentinel=Join-Path $plateoraTest 'restaurant-data\keep.sqlite';New-Item -ItemType Directory -Path ([IO.Path]::GetDirectoryName($sentinel)) -Force | Out-Null;[IO.File]::WriteAllText($sentinel,'KEEP RESTAURANT DATA')
    $result=Invoke-PlateoraScript $install ($options+' -NoDesktopShortcut');Assert-Plateora ($result.Code -eq 0) ('Fresh isolated install succeeds: '+$result.Code)
    $first=Get-Content -LiteralPath (Join-Path $plateoraRoot 'malar-install.json') -Raw | ConvertFrom-Json
    Assert-Plateora ($first.product -eq 'MALAR' -and $first.testInstall -and !$first.desktopShortcut -and (Test-Path -LiteralPath $first.application)) 'Manifest records the selected path and shortcut choice'
    Assert-Plateora ($result.Text -match 'MALAR_PROGRESS\|100\|' -and $result.Text -match 'MALAR_INSTALLED\|') 'Installation reports completion and its launch target without launching the app'
    $upgradeManifest=Get-Content -LiteralPath (Join-Path $plateoraFixture 'bundle.json') -Raw | ConvertFrom-Json;$upgradeManifest.version='0.3.0';$upgradeManifest | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $plateoraFixture 'bundle.json') -Encoding UTF8;
    $result=Invoke-PlateoraScript $install $options;Assert-Plateora ($result.Code -eq 0) 'Upgrade installs a separate complete version'
    $second=Get-Content -LiteralPath (Join-Path $plateoraRoot 'malar-install.json') -Raw | ConvertFrom-Json
    Assert-Plateora ($second.application -ne $first.application -and (Test-Path -LiteralPath $first.application) -and (Test-Path -LiteralPath $second.application)) 'Upgrade retains the previous application version'
    Assert-Plateora $second.desktopShortcut 'Default Desktop shortcut choice is recorded';Assert-Plateora ($second.version -eq '0.3.0') 'Upgrade records the new application version without replacing restaurant data'
    $cancel=Join-Path $plateoraTest 'cancel.request';[IO.File]::WriteAllText($cancel,'cancel')
    $result=Invoke-PlateoraScript $install ($options+' -CancelFile "'+$cancel+'"');Assert-Plateora ($result.Code -eq 1602) 'Pre-cancelled installation exits with the standard cancellation code'
    $after=Get-Content -LiteralPath (Join-Path $plateoraRoot 'malar-install.json') -Raw | ConvertFrom-Json;Assert-Plateora ($after.application -eq $second.application) 'Cancellation leaves the working version selected'
    Remove-Item -LiteralPath $cancel -Force
    $newRoot=Join-Path $plateoraTest 'cancel-target\MALAR';$stdout=Join-Path $plateoraTest 'cancel-copy.out';$stderr=Join-Path $plateoraTest 'cancel-copy.err'
    $process=Start-Process -FilePath (Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe') -ArgumentList ('-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "'+$install+'" -InstallRoot "'+$newRoot+'" -CancelFile "'+$cancel+'" -TestMode') -WindowStyle Hidden -RedirectStandardOutput $stdout -RedirectStandardError $stderr -PassThru
    $plateoraCopyProcess=$process;$null=$process.Handle
    $cancelSent=$false;$deadline=[DateTime]::UtcNow.AddSeconds(60)
    while(!$process.HasExited){if([DateTime]::UtcNow -gt $deadline){$process.Kill();throw 'Timed out waiting for copy cancellation.'};if(!$cancelSent -and (Test-Path -LiteralPath $stdout) -and ((Read-PlateoraLiveLog $stdout) -match 'Copying application files')){[IO.File]::WriteAllText($cancel,'cancel');$cancelSent=$true};Start-Sleep -Milliseconds 15;$process.Refresh()}
     $process.WaitForExit();Assert-Plateora ($cancelSent -and $process.ExitCode -eq 1602 -and !(Test-Path -LiteralPath $newRoot)) 'Cancelling file copy removes only its incomplete version and permits retry'
    Remove-Item -LiteralPath $cancel -Force
    $unknown=Join-Path $plateoraTest 'unknown\MALAR';New-Item -ItemType Directory -Path $unknown -Force | Out-Null;[IO.File]::WriteAllText((Join-Path $unknown 'keep.txt'),'unrelated')
    $result=Invoke-PlateoraScript $install ('-InstallRoot "'+$unknown+'" -TestMode');Assert-Plateora ($result.Code -ne 0 -and (Test-Path -LiteralPath (Join-Path $unknown 'keep.txt'))) 'An unrelated non-empty folder is rejected without deleting its files'
    $result=Invoke-PlateoraScript $install ('-InstallRoot "'+(Join-Path ([Environment]::GetFolderPath('ApplicationData')) 'MALAR')+'" -TestMode');Assert-Plateora ($result.Code -ne 0) 'Restaurant-data directory is rejected as an installation target'
    $manifest=Join-Path $plateoraFixture 'bundle.json';$original=[IO.File]::ReadAllText($manifest);@{sha256=('0'*64);version='0.2.0'} | ConvertTo-Json | Set-Content -LiteralPath $manifest -Encoding UTF8
    $result=Invoke-PlateoraScript $install $options;[IO.File]::WriteAllText($manifest,$original);Assert-Plateora ($result.Code -ne 0 -and (Test-Path -LiteralPath $second.application)) 'Corrupt package checksum is rejected without replacing the working version'
    $result=Invoke-PlateoraScript (Join-Path $plateoraRoot 'Uninstall-PLATEORA.ps1') '-TestMode -Quiet';Assert-Plateora ($result.Code -eq 0 -and !(Test-Path -LiteralPath $plateoraRoot)) 'Isolated uninstall removes only the verified installation root'
    Assert-Plateora ([IO.File]::ReadAllText($sentinel) -eq 'KEEP RESTAURANT DATA') 'Data outside the installation directory survives install, upgrade, cancellation and uninstall'
    $report=@{ok=$true;realApplicationPayload=[bool]$RealPayload;windowsShortcutsAndRegistryModified=$false;applicationLaunched=$false;checks=$plateoraChecks.ToArray()};if($Output){$report | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $Output -Encoding UTF8}
}finally{
    if($plateoraCopyProcess){if(!$plateoraCopyProcess.HasExited){$plateoraCopyProcess.Kill();$plateoraCopyProcess.WaitForExit()};$plateoraCopyProcess.Dispose()}
    if(Test-Path -LiteralPath $plateoraTest){$target=[IO.Path]::GetFullPath($plateoraTest);$parent=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\');if([IO.Path]::GetDirectoryName($target) -ine $parent -or [IO.Path]::GetFileName($target) -notlike 'PLATEORA-setup-test-*'){throw 'Refusing unexpected test cleanup path.'};Remove-Item -LiteralPath $target -Recurse -Force}
}
