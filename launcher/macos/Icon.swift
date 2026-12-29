// Draw the mark at each output resolution without a display or external assets.
import CoreGraphics
import Foundation
import ImageIO

let folder = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
let space = CGColorSpace(name: CGColorSpace.sRGB)!

func color(_ rgb: Int, _ alpha: CGFloat = 1) -> CGColor {
    let channels = [16, 8, 0].map { CGFloat((rgb >> $0) & 255) / 255 }
    return CGColor(colorSpace: space, components: channels + [alpha])!
}

// Continuous corners on a 64-unit canvas, leaving space for the shadow.
let tile = CGMutablePath()
tile.move(to: CGPoint(x: 32, y: 6))
for side in 0..<4 {
    let turn = CGAffineTransform(translationX: 32, y: 32)
        .rotated(by: CGFloat(side) * .pi / 2).translatedBy(x: -32, y: -32)
    func p(_ x: CGFloat, _ y: CGFloat) -> CGPoint { CGPoint(x: x, y: y).applying(turn) }
    tile.addLine(to: p(40, 6))
    tile.addCurve(to: p(54, 10), control1: p(48, 6), control2: p(51, 7))
    tile.addCurve(to: p(58, 24), control1: p(57, 13), control2: p(58, 16))
    tile.addLine(to: p(58, 32))
}
tile.closeSubpath()

func draw(_ pixels: Int) -> CGImage {
    let ctx = CGContext(data: nil, width: pixels, height: pixels, bitsPerComponent: 8,
                        bytesPerRow: 0, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    let scale = CGFloat(pixels) / 64
    ctx.translateBy(x: 0, y: CGFloat(pixels))
    ctx.scaleBy(x: scale, y: -scale)
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -scale), blur: 1.5 * scale, color: color(0, 0.38))
    ctx.addPath(tile)
    ctx.setFillColor(color(0x11151A))
    ctx.fillPath()
    ctx.restoreGState()
    ctx.addPath(tile)
    ctx.clip()
    let sheen = CGGradient(colorsSpace: space, colors: [color(0x36444D), color(0x1B2129), color(0x101216)] as CFArray, locations: nil)!
    ctx.drawLinearGradient(sheen, start: CGPoint(x: 24, y: 6), end: CGPoint(x: 40, y: 58),
                           options: [.drawsBeforeStartLocation, .drawsAfterEndLocation])
    ctx.addPath(tile)
    ctx.setStrokeColor(color(0xFFFFFF, 0.16))
    ctx.setLineWidth(0.65)
    ctx.strokePath()

    // Same facets and spacing as the 40 × 40 mark in public/mark.svg.
    ctx.translateBy(x: 12, y: 12)
    func facet(_ rgb: Int, _ points: [(CGFloat, CGFloat)]) {
        ctx.setFillColor(color(rgb))
        ctx.addLines(between: points.map { CGPoint(x: $0.0, y: $0.1) })
        ctx.fillPath()
    }
    facet(0x5CE6B3, [(20, 1), (39, 11), (20, 21), (1, 11)])
    for y in [CGFloat(16), CGFloat(25)] {
        facet(0x38B88E, [(1, y), (18, y + 9), (18, y + 14), (1, y + 5)])
        facet(0x65EEC0, [(39, y), (22, y + 9), (22, y + 14), (39, y + 5)])
    }
    return ctx.makeImage()!
}

for size in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let suffix = scale == 2 ? "@2x" : ""
        let file = folder.appendingPathComponent("icon_\(size)x\(size)\(suffix).png")
        let png = CGImageDestinationCreateWithURL(file as CFURL, "public.png" as CFString, 1, nil)!
        CGImageDestinationAddImage(png, draw(size * scale), nil)
        precondition(CGImageDestinationFinalize(png), "Could not save \(file.lastPathComponent)")
    }
}
