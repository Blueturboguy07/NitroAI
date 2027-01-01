// Test only, never merged: real keys and a real wheel on the Mac runner. in key <code> [cmd ctrl shift] | wheel <n> [cmd ctrl] | click <x> <y> | move <x> <y>
import CoreGraphics
import Foundation
let a = CommandLine.arguments
var flags: CGEventFlags = []
if a.contains("cmd") { flags.insert(.maskCommand) }; if a.contains("ctrl") { flags.insert(.maskControl) }; if a.contains("shift") { flags.insert(.maskShift) }
let src = CGEventSource(stateID: .hidSystemState)
func send(_ e: CGEvent?) { e?.flags = flags; e?.post(tap: .cghidEventTap); usleep(60000) }
let p = a.count > 3 ? CGPoint(x: Double(a[2]) ?? 0, y: Double(a[3]) ?? 0) : .zero
switch a[1] {
case "key": for down in [true, false] { send(CGEvent(keyboardEventSource: src, virtualKey: CGKeyCode(Int(a[2])!), keyDown: down)) }
case "wheel": let n = Int32(a[2])!; for _ in 0..<abs(n) { send(CGEvent(scrollWheelEvent2Source: src, units: .line, wheelCount: 1, wheel1: n > 0 ? 1 : -1, wheel2: 0, wheel3: 0)) }
case "move": send(CGEvent(mouseEventSource: src, mouseType: .mouseMoved, mouseCursorPosition: p, mouseButton: .left))
case "click": for t in [CGEventType.leftMouseDown, .leftMouseUp] { send(CGEvent(mouseEventSource: src, mouseType: t, mouseCursorPosition: p, mouseButton: .left)) }
default: exit(2) }
