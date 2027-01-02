// Rysuje ikonę aplikacji (1024×1024): biały dom i lupa na zielonym tle.
// Użycie: swift icon.swift wynik.png
import AppKit

let size = 1024
let image = NSBitmapImageRep(
    bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4,
    hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.saveGraphicsState()
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: image)

func color(_ rgb: Int) -> NSColor {
    NSColor(red: CGFloat(rgb >> 16 & 0xff) / 255, green: CGFloat(rgb >> 8 & 0xff) / 255,
            blue: CGFloat(rgb & 0xff) / 255, alpha: 1)
}

// tło według siatki ikon macOS: kwadrat 824 z zaokrąglonymi rogami
let tile = NSBezierPath(roundedRect: NSRect(x: 100, y: 100, width: 824, height: 824), xRadius: 186, yRadius: 186)
NSGradient(starting: color(0x17573a), ending: color(0x2f9669))!.draw(in: tile, angle: 90)

// komin, dach i ściany
color(0xffffff).setFill()
NSBezierPath(rect: NSRect(x: 620, y: 620, width: 70, height: 140)).fill()
let house = NSBezierPath()
house.move(to: NSPoint(x: 512, y: 800))
for point in [(812, 540), (732, 540), (732, 260), (292, 260), (292, 540), (212, 540)] {
    house.line(to: NSPoint(x: point.0, y: point.1))
}
house.close()
house.lineJoinStyle = .round
house.lineWidth = 24
color(0xffffff).setStroke()
house.fill()
house.stroke()

// drzwi i okno
color(0x1f6f4a).setFill()
NSBezierPath(roundedRect: NSRect(x: 372, y: 248, width: 110, height: 200), xRadius: 18, yRadius: 18).fill()
NSBezierPath(roundedRect: NSRect(x: 452, y: 510, width: 120, height: 110), xRadius: 18, yRadius: 18).fill()

// lupa: ciemna obwódka oddziela ją od białego domu
let lens = NSRect(x: 540, y: 250, width: 240, height: 240)
let handle = NSBezierPath()
handle.move(to: NSPoint(x: 748, y: 282))
handle.line(to: NSPoint(x: 842, y: 188))
handle.lineCapStyle = .round
for (width, tone) in [(CGFloat(104), 0x17573a), (CGFloat(60), 0xffd43b)] {
    color(tone).setStroke()
    handle.lineWidth = width
    handle.stroke()
}
color(0x2f9669).setFill()
NSBezierPath(ovalIn: lens).fill()
for (width, tone) in [(CGFloat(78), 0x17573a), (CGFloat(40), 0xffd43b)] {
    let ring = NSBezierPath(ovalIn: lens)
    color(tone).setStroke()
    ring.lineWidth = width
    ring.stroke()
}

NSGraphicsContext.restoreGraphicsState()
try! image.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: CommandLine.arguments[1]))
