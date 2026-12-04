param(
  [string]$Pattern = ""
)

$definition = @'
using System;
using System.Text;
using System.Collections.Generic;
using System.Runtime.InteropServices;

public class WinSwitcher {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

  public static List<Tuple<IntPtr, string>> GetVisibleWindows() {
    var list = new List<Tuple<IntPtr, string>>();
    EnumWindows((hWnd, lParam) => {
      if (IsWindowVisible(hWnd)) {
        var sb = new StringBuilder(256);
        GetWindowText(hWnd, sb, 256);
        var title = sb.ToString().Trim();
        if (!string.IsNullOrEmpty(title) && title != "Program Manager") {
          list.Add(new Tuple<IntPtr, string>(hWnd, title));
        }
      }
      return true;
    }, IntPtr.Zero);
    return list;
  }
}
'@

if (-not ([System.Management.Automation.PSTypeName]'WinSwitcher').Type) {
  Add-Type -TypeDefinition $definition
}

$windows = [WinSwitcher]::GetVisibleWindows()

if ([string]::IsNullOrWhiteSpace($Pattern)) {
  foreach ($win in $windows) {
    Write-Output $win.Item2
  }
} else {
  $match = $windows | Where-Object { $_.Item2 -like "*$Pattern*" } | Select-Object -First 1
  if ($match) {
    [WinSwitcher]::ShowWindow($match.Item1, 9) | Out-Null
    [WinSwitcher]::SetForegroundWindow($match.Item1) | Out-Null
    Write-Output "FOUND:$($match.Item2)"
  } else {
    foreach ($win in $windows) {
      Write-Output "TITLE:$($win.Item2)"
    }
  }
}
