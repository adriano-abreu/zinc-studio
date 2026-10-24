# Dev helper: saves an OS-level screenshot of a screen region (physical pixels).
# usage: screen-shot.ps1 -Out file.png -X 0 -Y 0 -W 800 -H 200
param([string]$Out, [int]$X, [int]$Y, [int]$W, [int]$H)
Add-Type -AssemblyName System.Drawing
Add-Type @'
using System;
using System.Runtime.InteropServices;
public static class Gdi {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetDC(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern int ReleaseDC(IntPtr hwnd, IntPtr hdc);
  [DllImport("gdi32.dll")] public static extern bool BitBlt(IntPtr dst, int x, int y, int w, int h, IntPtr src, int sx, int sy, uint rop);
}
'@
[Gdi]::SetProcessDPIAware() | Out-Null
$bmp = New-Object System.Drawing.Bitmap $W, $H
$g = [System.Drawing.Graphics]::FromImage($bmp)
$screen = [Gdi]::GetDC([IntPtr]::Zero)
$dst = $g.GetHdc()
# SRCCOPY | CAPTUREBLT: CAPTUREBLT includes layered (transparent) windows such as the toolbar.
[Gdi]::BitBlt($dst, 0, 0, $W, $H, $screen, $X, $Y, 0x00CC0020 -bor 0x40000000) | Out-Null
$g.ReleaseHdc($dst)
[Gdi]::ReleaseDC([IntPtr]::Zero, $screen) | Out-Null
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
