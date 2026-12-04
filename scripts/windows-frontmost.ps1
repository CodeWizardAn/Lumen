Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public class WinFg {
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
}
"@ -ErrorAction SilentlyContinue

$hwnd = [WinFg]::GetForegroundWindow()
$sb = New-Object System.Text.StringBuilder 512
[WinFg]::GetWindowText($hwnd, $sb, 512) | Out-Null
$pidOut = 0
[WinFg]::GetWindowThreadProcessId($hwnd, [ref]$pidOut) | Out-Null
$p = Get-Process -Id $pidOut -ErrorAction SilentlyContinue
$name = if ($p) { $p.ProcessName } else { "unknown" }
$title = $sb.ToString()
Write-Output "$name`t$name`t$pidOut`t$title"
