// MIT License - Copyright (c) fintonlabs.com
//
// Draws build/icon.icns: a deep-tide tile holding the app's own layout, a
// narrow rail beside a reading pane. Run with: swift scripts/make-icon.swift
import AppKit

func draw(_ px: Int) -> Data {
  let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4,
    hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  let s = CGFloat(px) / 1024

  // Apple's icon grid: an 824pt tile centred in 1024.
  let tile = NSRect(x: 100 * s, y: 100 * s, width: 824 * s, height: 824 * s)
  NSColor(srgbRed: 0.05, green: 0.40, blue: 0.42, alpha: 1).setFill()
  NSBezierPath(roundedRect: tile, xRadius: 185 * s, yRadius: 185 * s).fill()

  let rail = NSRect(x: 232 * s, y: 262 * s, width: 150 * s, height: 500 * s)
  NSColor(white: 1, alpha: 0.42).setFill()
  NSBezierPath(roundedRect: rail, xRadius: 44 * s, yRadius: 44 * s).fill()

  let pane = NSRect(x: 422 * s, y: 262 * s, width: 370 * s, height: 500 * s)
  NSColor(white: 1, alpha: 0.94).setFill()
  NSBezierPath(roundedRect: pane, xRadius: 44 * s, yRadius: 44 * s).fill()

  // Three switches in the rail; the top one is on.
  for (i, alpha) in [0.95, 0.5, 0.5].enumerated() {
    let dot = NSRect(x: 277 * s, y: (672 - CGFloat(i) * 96) * s, width: 60 * s, height: 60 * s)
    NSColor(white: 1, alpha: alpha).setFill()
    NSBezierPath(ovalIn: dot).fill()
  }

  NSGraphicsContext.restoreGraphicsState()
  return rep.representation(using: .png, properties: [:])!
}

let root = URL(fileURLWithPath: CommandLine.arguments[0]).deletingLastPathComponent().deletingLastPathComponent()
let set = root.appendingPathComponent("build/icon.iconset")
try? FileManager.default.removeItem(at: set)
try FileManager.default.createDirectory(at: set, withIntermediateDirectories: true)

for size in [16, 32, 128, 256, 512] {
  try draw(size).write(to: set.appendingPathComponent("icon_\(size)x\(size).png"))
  try draw(size * 2).write(to: set.appendingPathComponent("icon_\(size)x\(size)@2x.png"))
}

let task = Process()
task.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
task.arguments = ["-c", "icns", set.path, "-o", root.appendingPathComponent("build/icon.icns").path]
try task.run()
task.waitUntilExit()
try? FileManager.default.removeItem(at: set)
print(task.terminationStatus == 0 ? "wrote build/icon.icns" : "iconutil failed")
exit(task.terminationStatus)
