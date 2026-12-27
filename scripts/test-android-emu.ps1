param(
  [string]$AvdName = 'unbound_api31',
  [string]$ShotsDir = '',
  [ValidateRange(1, 65535)][int]$CdpPort = 9222,
  [switch]$ReuseRunning,
  [switch]$KeepRunning,
  # A CPU-only AVD can use -GpuMode software. On this workstation auto still
  # picks SwiftShader for the headless window and blocks the native UI at startup.
  [ValidatePattern('^[a-zA-Z0-9_]+$')][string]$GpuMode = 'host',
  [string[]]$ExtraArgs = @()
)

# PowerShell 5.1 treats native stderr banners (like adb daemon startup) as errors under 'Stop'
$ErrorActionPreference = 'Continue'

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$sdk = if ($env:ANDROID_HOME -and (Test-Path $env:ANDROID_HOME)) { $env:ANDROID_HOME } else { 'D:\DevTools\android-sdk' }
$avdHome = if ($env:ANDROID_AVD_HOME -and (Test-Path $env:ANDROID_AVD_HOME)) { $env:ANDROID_AVD_HOME } else { 'D:\DevTools\avd' }

$emu = Join-Path $sdk 'emulator\emulator.exe'
$adb = Join-Path $sdk 'platform-tools\adb.exe'
$apk = Join-Path $repoRoot 'android\app\build\outputs\apk\debug\app-debug.apk'
$runner = Join-Path $repoRoot 'tests\android-emu\run-android-emu-e2e.mjs'

if (-not (Test-Path $emu)) { throw "Android Emulator not found at $emu" }
if (-not (Test-Path $adb)) { throw "adb not found at $adb" }
if (-not (Test-Path $apk)) { throw "Debug APK not found at $apk. Run npm run build:android:local first." }
if (-not (Test-Path $runner)) { throw "E2E runner not found at $runner" }
$node = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source

if (-not $ShotsDir) {
  $ShotsDir = Join-Path $env:TEMP 'unbound-android12-e2e-shots'
}
New-Item -ItemType Directory -Force -Path $ShotsDir -ErrorAction Stop | Out-Null

$env:ANDROID_HOME = $sdk
$env:ANDROID_SDK_ROOT = $sdk
$env:ANDROID_AVD_HOME = $avdHome

function Test-UnboundAvdName([string]$DeviceSerial) {
  if ($DeviceSerial -notmatch '^emulator-\d+$') { return $false }
  $reply = @(& $adb -s $DeviceSerial emu avd name 2>$null)
  return ($LASTEXITCODE -eq 0 -and $reply.Count -gt 0 -and $reply[0].Trim() -ceq $AvdName)
}

function Invoke-UnboundDeviceAdb([string[]]$Arguments) {
  $result = & $adb -s $serial @Arguments
  if ($LASTEXITCODE -ne 0) { throw "adb -s $serial $($Arguments -join ' ') failed (exit $LASTEXITCODE)." }
  return $result
}

# Discovery is the only unscoped adb command. Never select a phone or a different AVD.
$devices = @(& $adb devices)
if ($LASTEXITCODE -ne 0) { throw 'Cannot enumerate Android devices.' }
$running = @(foreach ($line in $devices) {
  if ($line -match '^(emulator-\d+)\s+device\s*$') {
    $candidate = $Matches[1]
    if (Test-UnboundAvdName $candidate) { $candidate }
  }
})
if ($running.Count -gt 1) { throw "Multiple instances of $AvdName are running. Cannot select safely." }
if ($running.Count -and -not $ReuseRunning) { throw "$AvdName already running. Use -ReuseRunning to test it." }

$proc = $null
$forwardCreated = $false
$exitCode = 1
try {
  if ($running.Count) {
    $serial = $running[0]
    Write-Output "Reusing Android Emulator $AvdName ($serial)"
  } else {
    # Reserve a specific serial for this launch, skipping occupied console/adb pairs.
    $busyPorts = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port
    for ($port = 5554; $port -le 5682; $port += 2) {
      if ($busyPorts -contains $port -or $busyPorts -contains ($port + 1)) { continue }
      if ($devices -match "^emulator-$port\s") { continue }
      break
    }
    if ($port -gt 5682) { throw 'No free Android Emulator console port pair.' }
    $serial = "emulator-$port"
    $proc = Start-Process -FilePath $emu `
      -ArgumentList '-avd', $AvdName, '-port', $port, '-no-window', '-no-audio', '-no-boot-anim', '-gpu', $GpuMode, '-no-snapshot-save' `
      -PassThru -WindowStyle Hidden -ErrorAction Stop
    Write-Output "Booting Android 12 Emulator $AvdName ($serial) PID=$($proc.Id)..."
  }

  $booted = $false
  for ($i = 0; $i -lt 90; $i++) {
    $val = ("" + (& $adb -s $serial shell getprop sys.boot_completed 2>$null)).Trim()
    if ($LASTEXITCODE -eq 0 -and $val -eq '1') { $booted = $true; break }
    Start-Sleep -Seconds 2
  }
  if (-not $booted) { throw 'Android Emulator boot timed out.' }
  Start-Sleep -Seconds 3

  if (-not (Test-UnboundAvdName $serial)) { throw "$serial is not the requested AVD $AvdName." }
  $qemu = [string](Invoke-UnboundDeviceAdb @('shell', 'getprop', 'ro.kernel.qemu'))
  $api = [string](Invoke-UnboundDeviceAdb @('shell', 'getprop', 'ro.build.version.sdk'))
  if ($qemu.Trim() -ne '1' -or $api.Trim() -ne '31') {
    throw "Refusing to modify $serial. Expected emulator API 31, got ro.kernel.qemu=$qemu SDK=$api."
  }
  $provider = Invoke-UnboundDeviceAdb @('shell', 'dumpsys', 'webviewupdate') | Select-String '^\s*Current WebView package'
  if (-not $provider -or "$provider" -notmatch ':\s*\([^,]+,\s*91\.[\d.]+\)') {
    throw "Expected active WebView 91 on $serial. Reported: $provider"
  }
  Write-Output "$serial AVD=$AvdName API=$api ro.kernel.qemu=$qemu $provider"
  $renderer = Invoke-UnboundDeviceAdb @('shell', 'dumpsys', 'SurfaceFlinger') | Select-String '^\s*GLES:' | Select-Object -First 1
  Write-Output "Display renderer $renderer"

  Write-Output '--- Installing Latest Debug APK (Fresh State) ---'
  Invoke-UnboundDeviceAdb @('install', '-r', $apk) | Out-Null
  $clear = Invoke-UnboundDeviceAdb @('shell', 'pm', 'clear', 'app.unbound.story')
  if ($clear -notcontains 'Success') { throw "Failed to clear app.unbound.story on $serial." }
  Invoke-UnboundDeviceAdb @('logcat', '-c') | Out-Null

  Write-Output '--- Launching app.unbound.story ---'
  Invoke-UnboundDeviceAdb @('shell', 'am', 'start', '-n', 'app.unbound.story/.MainActivity') | Out-Null

  $appPid = ''
  $socketReady = $false
  for ($i = 0; $i -lt 60; $i++) {
    $pidRaw = ("" + (& $adb -s $serial shell pidof app.unbound.story 2>$null)).Trim()
    if ($LASTEXITCODE -eq 0 -and $pidRaw -match '^\d+(\s+\d+)*$') {
      # Take first PID if multiple exist
      $appPid = ($pidRaw -split '\s+')[0]
      $unixSock = & $adb -s $serial shell cat /proc/net/unix 2>$null
      if ($LASTEXITCODE -eq 0 -and $unixSock -match "@webview_devtools_remote_$appPid\s*$") {
        $socketReady = $true
        break
      }
    }
    Start-Sleep -Milliseconds 500
  }
  if (-not $appPid) { throw 'app.unbound.story did not start.' }
  if (-not $socketReady) { throw "WebView DevTools socket webview_devtools_remote_$appPid did not appear in time." }
  Start-Sleep -Seconds 2

  $local = "tcp:$CdpPort"
  $remote = "localabstract:webview_devtools_remote_$appPid"
  Invoke-UnboundDeviceAdb @('forward', '--no-rebind', $local, $remote) | Out-Null
  $forwardCreated = $true

  Write-Output '--- Running Android 12 True-Native E2E Suite ---'
  & $node $runner --adb $adb --serial $serial --shots $ShotsDir --cdp-port $CdpPort @ExtraArgs
  $nodeExit = $LASTEXITCODE

  Write-Output '--- Checking Android Logcat for Fatal / UnboundBridge Crashes ---'
  $deviceLog = Invoke-UnboundDeviceAdb @('logcat', '-d')
  if (-not $deviceLog) { throw "Empty logcat from $serial. Cannot verify run." }
  # Long image responses can cycle the main buffer. Also inspect the crash buffer.
  $crashLog = Invoke-UnboundDeviceAdb @('logcat', '-b', 'crash', '-d')
  $fatalLines = (@($deviceLog) + @($crashLog)) | Select-String -Pattern 'AndroidRuntime.*FATAL|libc.*Fatal signal|UnboundBridge.*Exception|Object\.groupBy|Uncaught ReferenceError|Uncaught SyntaxError'
  if ($fatalLines) {
    Write-Error "Fatal logcat entries detected:`n$($fatalLines -join "`n")"
    $exitCode = 1
  } elseif ($nodeExit -ne 0) {
    $exitCode = $nodeExit
  } else {
    Write-Output 'Logcat clean: zero fatal crashes or JS syntax/reference errors.'
    $exitCode = 0
  }
} finally {
  if ($forwardCreated) {
    $forwards = & $adb -s $serial forward --list
    if ($LASTEXITCODE -ne 0) {
      Write-Error "Cannot verify CDP forwarding ownership for $serial. Skipping removal."
      $exitCode = 1
    } elseif ($forwards -match "^$serial\s+$local\s+$remote\s*$") {
      & $adb -s $serial forward --remove $local | Out-Null
      if ($LASTEXITCODE -ne 0) { Write-Error "Failed to remove $local for $serial."; $exitCode = 1 }
    }
  }
  if ($proc -and -not $KeepRunning) {
    if (-not $proc.HasExited -and (Test-UnboundAvdName $serial)) {
      & $adb -s $serial emu kill 2>$null | Out-Null
    }
    # The emulator can exit while Stop-Process is inspecting the target.
    # Wait on the original process handle, including after a forced shutdown.
    if (-not $proc.WaitForExit(10000)) {
      try { $proc.Kill() } catch {
        if (-not $proc.HasExited) { throw }
      }
      if (-not $proc.WaitForExit(5000)) { throw "Test emulator $serial did not exit." }
    }
    Write-Output "Test emulator $serial exited (PID=$($proc.Id))."
  }
}

exit $exitCode
