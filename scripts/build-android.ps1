#Requires -Version 7
$ErrorActionPreference = 'Stop'
$localEnv = 'D:\code\tools\android-env.ps1'
if (Test-Path -LiteralPath $localEnv) { . $localEnv }
Push-Location (Split-Path -Parent $PSScriptRoot)
try {
  npm.cmd test
  if ($LASTEXITCODE) { throw 'Tests failed' }
  npm.cmd run build
  if ($LASTEXITCODE) { throw 'Web build failed' }
  if (!(Test-Path android/app/build.gradle)) {
    .\node_modules\.bin\cap.cmd add android
    if ($LASTEXITCODE) { throw 'Android platform creation failed' }
  }
  node.exe scripts/patch-android-manifest.mjs
  if ($LASTEXITCODE) { throw 'Manifest patch failed' }
  .\node_modules\.bin\cap.cmd sync android
  if ($LASTEXITCODE) { throw 'Android sync failed' }
  Set-Location android
  if (Test-Path 'D:\code\tools\gradle-8.11.1\bin\gradle.bat') {
    & 'D:\code\tools\gradle-8.11.1\bin\gradle.bat' assembleDebug --console=plain --max-workers=5
  } else {
    .\gradlew.bat assembleDebug
  }
  if ($LASTEXITCODE) { throw 'Gradle failed' }
  $apk = (Resolve-Path 'app/build/outputs/apk/debug/app-debug.apk').Path
  $tools = Get-ChildItem "$env:ANDROID_HOME\build-tools" -Directory |
    Where-Object { $_.Name -match '^\d+\.\d+\.\d+$' -and (Test-Path "$($_.FullName)\apksigner.bat") } |
    Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
  if (!$tools) { throw 'Android Build Tools apksigner not found' }
  & "$($tools.FullName)\apksigner.bat" verify $apk
  if ($LASTEXITCODE) { throw 'APK verification failed' }
  Write-Output $apk
} finally {
  Pop-Location
}
