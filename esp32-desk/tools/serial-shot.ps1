# A picture of what the board's screen shows right now: sends `shot` over USB serial and turns the answer into a PNG.
#   powershell -File esp32-desk/tools/serial-shot.ps1 -Out C:\temp\screen.png [-Port COM4]
# Opens the port with DTR and RTS off, so the board does not reset. Close the Arduino serial monitor first.
# Needs Node (tools/shot-to-png.js). The raw lines are kept next to the PNG (.log).
param(
  [string]$Port = "COM4",
  [Parameter(Mandatory = $true)][string]$Out,
  [int]$TimeoutSec = 90
)
$ErrorActionPreference = "Stop"
$log = [System.IO.Path]::ChangeExtension($Out, ".log")
$sp = New-Object System.IO.Ports.SerialPort $Port, 115200
$sp.DtrEnable = $false
$sp.RtsEnable = $false
$sp.NewLine = "`n"
$sp.Open()
$text = New-Object System.Text.StringBuilder
try {
  Start-Sleep -Milliseconds 200
  $sp.DiscardInBuffer()
  $sp.WriteLine("shot")
  $t0 = Get-Date
  $tail = ""
  while ($true) {
    if (((Get-Date) - $t0).TotalSeconds -gt $TimeoutSec) { throw "no 'SHOT END' within $TimeoutSec s" }
    if ($sp.BytesToRead -gt 0) {
      $chunk = $sp.ReadExisting()
      [void]$text.Append($chunk)
      $tail = $tail + $chunk
      if ($tail.Length -gt 64) { $tail = $tail.Substring($tail.Length - 64) }
    } else { Start-Sleep -Milliseconds 20 }
    if ($tail.Contains("SHOT END")) { break }
  }
} finally {
  $sp.Close()
}
[System.IO.File]::WriteAllText($log, $text.ToString(), (New-Object System.Text.UTF8Encoding($false)))
& node (Join-Path $PSScriptRoot "shot-to-png.js") $log $Out
exit $LASTEXITCODE
