# Test only, never merged. Real keys (keybd_event with scan codes) and the real mouse wheel (mouse_event) on the real app.
$ErrorActionPreference = 'Stop'
Add-Type @'
using System; using System.Runtime.InteropServices; using System.Threading;
public static class In {
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll")] static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, uint dx, uint dy, int data, UIntPtr extra);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] static extern int GetSystemMetrics(int i);
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)] struct DEVMODE { [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string name; public short spec, driver, size, extra; public int fields; public int px, py, orient, fixedOut; public short color, duplex, yres, tt, collate; [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string form; public short logpix; public int bpp, w, h, flags, freq, a, b, c, d, e, f, g, i; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern bool EnumDisplaySettings(string n, int m, ref DEVMODE d);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int ChangeDisplaySettings(ref DEVMODE d, int f);
  public static string Screen(int w, int h) { var d = new DEVMODE(); d.size = (short)Marshal.SizeOf(typeof(DEVMODE)); EnumDisplaySettings(null, -1, ref d); d.w = w; d.h = h; d.fields = 0x180000; int r = ChangeDisplaySettings(ref d, 0); Thread.Sleep(1500); return r + " -> " + GetSystemMetrics(0) + "x" + GetSystemMetrics(1); }
  public static void Down(byte vk) { keybd_event(vk, (byte)MapVirtualKey(vk, 0), 0, UIntPtr.Zero); Thread.Sleep(40); }
  public static void Up(byte vk) { keybd_event(vk, (byte)MapVirtualKey(vk, 0), 2, UIntPtr.Zero); Thread.Sleep(40); }
  public static void Keys(params byte[] k) { foreach (var x in k) Down(x); for (int j = k.Length - 1; j >= 0; j--) Up(k[j]); Thread.Sleep(350); }
  public static void Move(int x, int y) { SetCursorPos(x, y); Thread.Sleep(80); mouse_event(1, 1, 0, 0, UIntPtr.Zero); Thread.Sleep(80); }
  public static void Click(int x, int y) { Move(x, y); mouse_event(2, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(60); mouse_event(4, 0, 0, 0, UIntPtr.Zero); Thread.Sleep(300); }
  public static void Wheel(int notches, int pause) { int s = Math.Sign(notches); for (int j = 0; j < Math.Abs(notches); j++) { mouse_event(0x0800, 0, 0, 120 * s, UIntPtr.Zero); Thread.Sleep(pause); } Thread.Sleep(400); }
}
'@
$Ctrl = [byte]0x11; $Shift = [byte]0x10
function Ask($path, $body) { $r = if ($body) { Invoke-RestMethod "http://127.0.0.1:18431/$path" -Method Post -Body $body } else { Invoke-RestMethod "http://127.0.0.1:18431/$path" }; if ($r.error) { throw "$path : $($r.error)" }; $r.ok }
function Say($t) { Write-Host $t; Add-Content "$env:OUT/result.txt" $t }
function Zoom { @(Ask 'state')[-1].zoom }
function Start-App {
  $script:p = Start-Process -FilePath "$PWD\node_modules\electron\dist\electron.exe" -ArgumentList '.' -PassThru -RedirectStandardOutput "$env:OUT/app-$([guid]::NewGuid().ToString('N').Substring(0,4)).log" -RedirectStandardError "$env:OUT/err-$([guid]::NewGuid().ToString('N').Substring(0,4)).log"
  $up = $false; foreach ($i in 1..40) { Start-Sleep 1; try { if (@(Ask 'state').Count -and @(Ask 'state')[0].url) { $up = $true; break } } catch {} }
  if (-not $up) { Add-Type -AssemblyName System.Windows.Forms, System.Drawing; $b = New-Object Drawing.Bitmap 1920, 1080; [Drawing.Graphics]::FromImage($b).CopyFromScreen(0, 0, 0, 0, $b.Size); $b.Save("$env:OUT/no-start.png"); Copy-Item "$env:USERDATA/crash.log" $env:OUT -ErrorAction SilentlyContinue; throw "the app did not start (ended: $($p.HasExited))" }
  Start-Sleep 2
  $null = Ask 'size?w=1536&h=768&x=0&y=0'; Start-Sleep 1
  [In]::Click(700, 14) # the title bar: the window is in front now
  [In]::Move(800, 450)
}
function Stop-App { $null = Ask 'quit'; if (-not $p.WaitForExit(15000)) { Say 'the app did not end in 15 s' } ; Start-Sleep 1 }
function Go($path) { $null = Ask 'js' "history.pushState({}, '', '$path'); dispatchEvent(new PopStateEvent('popstate', { state: {} })); 1"; Start-Sleep -Milliseconds 900 }
function Hundred { $null = Ask 'js' '1'; [In]::Keys($Ctrl, 0x30); if ((Zoom) -ne 1) { Say "  (Ctrl 0 did not give 100 %: $(Zoom))" } }
function Try-It($name, [scriptblock]$do) { $a = Zoom; & $do; $b = Zoom; Say ("{0,-46} {1,6} -> {2,-6} {3}" -f $name, $a, $b, $(if ($a -eq $b) { 'nothing' } else { 'ZOOM' })) }

Say "screen: $([In]::Screen(1920, 1080))"
Start-App
Say "seed: $(Ask 'seed')"
Stop-App; Start-App
Say "window: $(Ask 'state' | ConvertTo-Json -Compress -Depth 4)"

Say '--- keys'
Try-It 'Ctrl and = (no Shift)' { [In]::Keys($Ctrl, 0xBB) }; Hundred
Try-It 'Ctrl and + (with Shift)' { [In]::Keys($Ctrl, $Shift, 0xBB) }; Hundred
Try-It 'Ctrl and + of the number block' { [In]::Keys($Ctrl, 0x6B) }; Hundred
Try-It 'Ctrl and -' { [In]::Keys($Ctrl, 0xBD) }
Try-It 'Ctrl and 0' { [In]::Keys($Ctrl, 0x30) }
Try-It 'Ctrl and - of the number block' { [In]::Keys($Ctrl, 0x6D) }
Try-It 'Ctrl and 0 of the number block' { [In]::Keys($Ctrl, 0x60) }; Hundred

Say '--- mouse wheel'
Try-It 'Ctrl and wheel up, 1 step' { [In]::Down($Ctrl); [In]::Wheel(1, 100); [In]::Up($Ctrl) }; Hundred
Try-It 'Ctrl and wheel down, 1 step' { [In]::Down($Ctrl); [In]::Wheel(-1, 100); [In]::Up($Ctrl) }; Hundred
$up = @(); [In]::Down($Ctrl); foreach ($i in 1..10) { [In]::Wheel(1, 50); $up += Zoom }; [In]::Up($Ctrl); Say "wheel up, step by step:   $($up -join ' ')"; Hundred
$dn = @(); [In]::Down($Ctrl); foreach ($i in 1..7) { [In]::Wheel(-1, 50); $dn += Zoom }; [In]::Up($Ctrl); Say "wheel down, step by step: $($dn -join ' ')"; Hundred
Try-It 'Ctrl and 30 very fast steps up' { [In]::Down($Ctrl); [In]::Wheel(30, 5); [In]::Up($Ctrl) }; Hundred
Go '/notes/n1/editor'
$sc = "Math.round([...document.querySelectorAll('div')].find((e) => e.className.includes('overflow-y-auto') && e.scrollHeight > e.clientHeight)?.scrollTop ?? -1)"
$null = Ask 'js' "window.__z = []; addEventListener('wheel', (e) => __z.push([e.ctrlKey, e.deltaY]), { capture: true, passive: true }); 1"
[In]::Move(500, 450); $s0 = Ask 'js' $sc; $z0 = Zoom; [In]::Wheel(-3, 100); Say "wheel with no Ctrl: scroll $s0 -> $(Ask 'js' $sc), zoom $z0 -> $(Zoom)"
$s1 = Ask 'js' $sc; [In]::Down($Ctrl); [In]::Wheel(-1, 100); [In]::Up($Ctrl); Say "wheel with Ctrl: scroll $s1 -> $(Ask 'js' $sc), zoom -> $(Zoom), wheel events $(Ask 'js' 'JSON.stringify(__z)')"; Hundred

$null = Ask 'js' "window.__own = (e) => { if (e.ctrlKey) e.preventDefault() }; addEventListener('wheel', __own, { passive: false }); 1"
Try-It 'Ctrl and wheel over a part with its own zoom' { [In]::Down($Ctrl); [In]::Wheel(2, 100); [In]::Up($Ctrl) }; $null = Ask 'js' "removeEventListener('wheel', __own); 1"; Hundred

Say '--- PDF export'
$p1 = Ask 'pdf?name=a'; [In]::Keys($Ctrl, $Shift, 0xBB); [In]::Keys($Ctrl, $Shift, 0xBB); [In]::Keys($Ctrl, $Shift, 0xBB); $z = Zoom; $p2 = Ask 'pdf?name=b'
Say "at 100 %: $($p1.pages) pages, $($p1.bytes) bytes; at zoom $z : $($p2.pages) pages, $($p2.bytes) bytes"; Hundred

Say '--- the zoom stays'
[In]::Down($Ctrl); [In]::Wheel(3, 80); [In]::Up($Ctrl); if ((Zoom) -eq 1) { [In]::Keys($Ctrl, $Shift, 0xBB); [In]::Keys($Ctrl, $Shift, 0xBB) }
$k = Zoom; Go '/settings'; $a = Zoom; Go '/'; $b = Zoom; $null = Ask 'js' 'location.reload(); 1'; Start-Sleep 2; $c = Zoom
Stop-App; Start-App
Say "set $k; settings page $a; dashboard $b; after a reload $c; after a new start of the app $(Zoom)"; Hundred

Say '--- a second window of the app (Ctrl and click on Settings)'
$r = Ask 'js' "(() => { const b = document.querySelector('a[href=""/settings""]').getBoundingClientRect(); return [b.x + 40, b.y + b.height / 2] })()"
$o = @(Ask 'state')[0].bounds; [In]::Down($Ctrl); [In]::Click([int]($o.x + $r[0]), [int]($o.y + $r[1])); [In]::Up($Ctrl); Start-Sleep 2
$w = @(Ask 'state'); Say "windows: $($w.Count)"
if ($w.Count -gt 1) {
  $w = @($w | Sort-Object id) # the newest window is the last one
  $null = Ask "size?id=$($w[-1].id)&w=1000&h=700&x=200&y=100"; [In]::Click(700, 114); [In]::Move(700, 450)
  [In]::Down($Ctrl); [In]::Wheel(1, 100); [In]::Up($Ctrl); Say "the window in front: $((@(Ask 'state') | Where-Object focused).url)"; Say "wheel in the second window: $((@(Ask 'state') | ForEach-Object { "$($_.url) $($_.zoom)" }) -join ', ')"; Hundred
  $null = Ask "js?id=$($w[-1].id)" 'setTimeout(() => window.close(), 50); 1'; Start-Sleep 1
}

Say '--- pictures'
$null = Ask 'size?w=1536&h=768&x=0&y=0'; [In]::Click(700, 14); [In]::Move(800, 450)
foreach ($t in 50, 100, 150, 200) {
  Hundred; [In]::Down($Ctrl); foreach ($i in 1..9) { if ([math]::Abs((Zoom) * 100 - $t) -lt 1) { break }; [In]::Wheel($(if ($t -gt 100) { 1 } else { -1 }), 60) }; [In]::Up($Ctrl)
  if ([math]::Abs((Zoom) * 100 - $t) -ge 1) { Say "$t % is not possible with the wheel (now $(Zoom))"; continue }
  foreach ($v in @('dashboard', '/'), @('editor', '/notes/n1/editor'), @('chat', '/notes/n1/chat')) { Go $v[1]; $null = Ask "shot?name=$($v[0])-$t"; Say "$($v[0])-$t.png, view $(@(Ask 'state')[0].view)" }
}
Hundred; Stop-App
Say 'end'
