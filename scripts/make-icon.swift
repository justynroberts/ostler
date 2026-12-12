// MIT License - Copyright (c) fintonlabs.com
//
// Draws build/icon.icns: a deep-tide tile holding a horseshoe, the ostler's trade,
// with six nail holes for server slots and one lit: a server switched on.
// public/favicon.svg and site/logo.svg are the same drawing; keep them in step.
// Run with: swift scripts/make-icon.swift
import AppKit

func draw(_ px: Int) -> Data {
  let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4,
    hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  let s = CGFloat(px) / 1024
  // The SVG is drawn with y pointing down; flip to AppKit's y-up.
  func p(_ x: CGFloat, _ y: CGFloat) -> NSPoint { NSPoint(x: x * s, y: (1024 - y) * s) }

  let tide = NSColor(srgbRed: 0x0d / 255, green: 0x66 / 255, blue: 0x6b / 255, alpha: 1)
  // Apple's icon grid: an 824pt tile centred in 1024.
  tide.setFill()
  NSBezierPath(roundedRect: NSRect(x: 100 * s, y: 100 * s, width: 824 * s, height: 824 * s), xRadius: 185 * s, yRadius: 185 * s).fill()

  // A ring open at the heels: from 237 degrees round through the toe to -57 (screen angles, y down).
  let shoe = NSBezierPath()
  shoe.appendArc(withCenter: p(512, 520), radius: 225 * s, startAngle: -237, endAngle: 57, clockwise: false)
  shoe.lineWidth = 128 * s
  shoe.lineCapStyle = .round
  NSColor(srgbRed: 0xf4 / 255, green: 0xf8 / 255, blue: 0xf8 / 255, alpha: 1).setStroke()
  shoe.stroke()

  func hole(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat, _ color: NSColor) {
    color.setFill()
    let c = p(x, y)
    NSBezierPath(ovalIn: NSRect(x: c.x - r * s, y: c.y - r * s, width: 2 * r * s, height: 2 * r * s)).fill()
  }
  for (x, y) in [(308.1, 615.1), (406.4, 718.7), (729.3, 461.8), (715.9, 615.1), (617.6, 718.7)] as [(CGFloat, CGFloat)] {
    hole(x, y, 21, tide)
  }
  hole(294.7, 461.8, 23, NSColor(srgbRed: 0x4f / 255, green: 0xb8 / 255, blue: 0xb0 / 255, alpha: 1))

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
// A large PNG for the README and the site's social card.
try draw(512).write(to: root.appendingPathComponent("site/icon-512.png"))

let task = Process()
task.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
task.arguments = ["-c", "icns", set.path, "-o", root.appendingPathComponent("build/icon.icns").path]
try task.run()
task.waitUntilExit()
try? FileManager.default.removeItem(at: set)
print(task.terminationStatus == 0 ? "wrote build/icon.icns" : "iconutil failed")
exit(task.terminationStatus)
