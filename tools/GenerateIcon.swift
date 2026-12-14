import AppKit
import Foundation

struct RingColor {
    let position: Double
    let red: CGFloat
    let green: CGFloat
    let blue: CGFloat
}

let stops = [
    RingColor(position: 0, red: 0.31, green: 0.93, blue: 0.45),
    RingColor(position: 0.618, red: 0.31, green: 0.93, blue: 0.45),
    RingColor(position: 0.7036666667, red: 1.0, green: 0.89, blue: 0.29),
    RingColor(position: 0.7893333333, red: 1.0, green: 0.67, blue: 0.26),
    RingColor(position: 0.875, red: 0.96, green: 0.50, blue: 0.47),
    RingColor(position: 1, red: 1.0, green: 0.19, blue: 0.14)
]

func color(at fraction: Double) -> NSColor {
    let nextIndex = stops.firstIndex { $0.position > fraction } ?? stops.count - 1
    let previous = stops[max(0, nextIndex - 1)]
    let next = stops[nextIndex]
    let t = CGFloat((fraction - previous.position) / max(0.0001, next.position - previous.position))
    return NSColor(srgbRed: previous.red + (next.red - previous.red) * t,
                   green: previous.green + (next.green - previous.green) * t,
                   blue: previous.blue + (next.blue - previous.blue) * t,
                   alpha: 1)
}

func renderMaster() -> NSBitmapImageRep {
    let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1024, pixelsHigh: 1024,
                                  bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
                                  isPlanar: false, colorSpaceName: .deviceRGB,
                                  bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: bitmap)
    NSGraphicsContext.current?.imageInterpolation = .high
    NSColor.clear.setFill()
    NSRect(x: 0, y: 0, width: 1024, height: 1024).fill(using: .copy)

    let tile = NSBezierPath(roundedRect: NSRect(x: 72, y: 72, width: 880, height: 880),
                            xRadius: 200, yRadius: 200)
    NSGraphicsContext.saveGraphicsState()
    let shadow = NSShadow()
    shadow.shadowColor = NSColor.black.withAlphaComponent(0.16)
    shadow.shadowBlurRadius = 24
    shadow.shadowOffset = NSSize(width: 0, height: -8)
    shadow.set()
    NSColor(srgbRed: 0.995, green: 0.995, blue: 0.976, alpha: 1).setFill()
    tile.fill()
    NSGraphicsContext.restoreGraphicsState()

    NSGraphicsContext.saveGraphicsState()
    tile.addClip()
    let glow = NSGradient(starting: NSColor(srgbRed: 0.88, green: 1, blue: 0.89, alpha: 1),
                          ending: NSColor(srgbRed: 0.995, green: 0.995, blue: 0.976, alpha: 1))!
    glow.draw(fromCenter: NSPoint(x: 512, y: 590), radius: 20,
              toCenter: NSPoint(x: 512, y: 512), radius: 425,
              options: [.drawsBeforeStartingLocation, .drawsAfterEndingLocation])
    NSGraphicsContext.restoreGraphicsState()

    let center = NSPoint(x: 512, y: 512)
    let segments = 1440
    for index in 0..<segments {
        let fraction = Double(index) / Double(segments)
        color(at: fraction).setStroke()
        let arc = NSBezierPath()
        arc.lineWidth = 53
        arc.lineCapStyle = .butt
        arc.appendArc(withCenter: center, radius: 325,
                      startAngle: CGFloat(90 - fraction * 360),
                      endAngle: CGFloat(90 - (Double(index + 1) / Double(segments)) * 360 - 0.12),
                      clockwise: true)
        arc.stroke()
    }

    let ink = NSColor(srgbRed: 0.20, green: 0.26, blue: 0.22, alpha: 1)
    NSColor(srgbRed: 0.995, green: 0.995, blue: 0.976, alpha: 1).setFill()
    NSBezierPath(ovalIn: NSRect(x: 483, y: 808, width: 58, height: 58)).fill()
    ink.setStroke()
    let pointer = NSBezierPath(ovalIn: NSRect(x: 495, y: 820, width: 34, height: 34))
    pointer.lineWidth = 8
    pointer.stroke()

    let text = NSAttributedString(string: "4:00", attributes: [
        .font: NSFont(name: "Times New Roman", size: 194) ?? NSFont.systemFont(ofSize: 194),
        .foregroundColor: ink
    ])
    let size = text.size()
    text.draw(at: NSPoint(x: (1024 - size.width) / 2, y: 590 - size.height / 2))
    NSGraphicsContext.restoreGraphicsState()
    return bitmap
}

func resizedPNG(_ original: NSBitmapImageRep, pixels: Int) -> Data {
    let output = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels,
                                  bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true,
                                  isPlanar: false, colorSpaceName: .deviceRGB,
                                  bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: output)
    NSGraphicsContext.current?.imageInterpolation = .high
    let image = NSImage(cgImage: original.cgImage!, size: NSSize(width: 1024, height: 1024))
    image.draw(in: NSRect(x: 0, y: 0, width: pixels, height: pixels),
               from: .zero, operation: .copy, fraction: 1)
    NSGraphicsContext.restoreGraphicsState()
    return output.representation(using: .png, properties: [:])!
}

guard CommandLine.arguments.count == 3 else {
    fputs("Usage: GenerateIcon <master.png> <AppIcon.iconset>\n", stderr)
    exit(1)
}

do {
    let pngURL = URL(fileURLWithPath: CommandLine.arguments[1])
    let iconsetURL = URL(fileURLWithPath: CommandLine.arguments[2], isDirectory: true)
    try FileManager.default.createDirectory(at: pngURL.deletingLastPathComponent(), withIntermediateDirectories: true)
    try FileManager.default.createDirectory(at: iconsetURL, withIntermediateDirectories: true)
    let master = renderMaster()
    try master.representation(using: .png, properties: [:])!.write(to: pngURL, options: .atomic)
    for pointSize in [16, 32, 128, 256, 512] {
        for scale in [1, 2] {
            let suffix = scale == 1 ? "" : "@2x"
            let url = iconsetURL.appendingPathComponent("icon_\(pointSize)x\(pointSize)\(suffix).png")
            try resizedPNG(master, pixels: pointSize * scale).write(to: url, options: .atomic)
        }
    }
    print("Generated \(pngURL.path)")
} catch {
    fputs("Icon generation failed: \(error)\n", stderr)
    exit(1)
}
