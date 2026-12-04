param(
  [int]$x,
  [int]$y,
  [int]$clickCount = 1
)

$definition = @'
using System;
using System.Runtime.InteropServices;

public static class WiserMouse {
  [StructLayout(LayoutKind.Sequential)]
  public struct POINT {
    public int X;
    public int Y;
  }

  [DllImport("user32.dll")]
  public static extern bool SetProcessDPIAware();

  [DllImport("user32.dll")]
  public static extern bool GetCursorPos(out POINT point);

  [DllImport("user32.dll")]
  public static extern bool SetCursorPos(int x, int y);

  [DllImport("user32.dll")]
  public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
}
'@

if (-not ([System.Management.Automation.PSTypeName]'WiserMouse').Type) {
  Add-Type -TypeDefinition $definition
}

[WiserMouse]::SetProcessDPIAware() | Out-Null
$pointerWasAt = New-Object WiserMouse+POINT
[WiserMouse]::GetCursorPos([ref]$pointerWasAt) | Out-Null
[WiserMouse]::SetCursorPos($x, $y) | Out-Null

for ($clickNumber = 1; $clickNumber -le $clickCount; $clickNumber++) {
  [WiserMouse]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 40
  [WiserMouse]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
  Start-Sleep -Milliseconds 40
}

[WiserMouse]::SetCursorPos($pointerWasAt.X, $pointerWasAt.Y) | Out-Null
