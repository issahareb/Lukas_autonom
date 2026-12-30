// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import Metal
import ModelIO
import SceneKit
import SceneKit.ModelIO
import SwiftUI

/// Lukas' head as a 3D model (scripts/head.mjs). He blinks, looks around while he thinks and changes
/// from one expression to the next. Large heads turn with the finger and wink at a tap.
struct HeadView: View {
    var expression: FaceExpression = .neutral
    var thinks = false
    var plays = false
    /// The conversation he moves his mouth to.
    var voice: VoiceModel?
    @State private var model: HeadModel?
    @State private var isDrawn = false
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        let accent = Look.shared.accent
        ZStack {
            if !isDrawn {
                // The same head as a picture, until the model is on the screen and on phones without 3D graphics.
                Image(uiImage: HeadPicture.of(expression, accent)).resizable()
            }
            if let model {
                HeadScene(model: model, expression: expression, thinks: thinks, plays: plays, voice: voice, still: still, accent: accent) { isDrawn = true }
            }
        }
        .aspectRatio(1, contentMode: .fit)
        .background {
            if plays { GeometryReader { shadow($0.size.width) } }
        }
        .task { model = await HeadModel.shared.value }
        .accessibilityHidden(true)
    }

    private func shadow(_ size: CGFloat) -> some View {
        Ellipse().fill(.black.opacity(0.22)).frame(width: size * 0.52, height: size * 0.05).blur(radius: size * 0.03)
            .position(x: size / 2, y: size * 0.93)
    }
}

/// His head as a picture, in the colour he wears.
@MainActor enum HeadPicture {
    private static var made: [String: UIImage] = [:]
    private static var worn = Accent.ice

    static func of(_ expression: FaceExpression, _ accent: Accent) -> UIImage {
        if accent != worn { worn = accent; made = [:] }
        if let known = made[expression.rawValue] { return known }
        let drawn = UIImage(named: "Head-\(expression.rawValue)") ?? UIImage(), picture = drawn.cgImage.flatMap { recoloured($0, accent) }.map { UIImage(cgImage: $0) } ?? drawn
        made[expression.rawValue] = picture
        return picture
    }

    nonisolated static func recoloured(_ picture: CGImage, _ accent: Accent) -> CGImage? {
        guard accent != .ice else { return picture }
        let width = picture.width, height = picture.height
        guard width > 0, height > 0, let space = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
        var pixels = [UInt8](repeating: 0, count: width * height * 4)
        return pixels.withUnsafeMutableBytes { memory -> CGImage? in
            guard let canvas = CGContext(data: memory.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
            canvas.draw(picture, in: CGRect(x: 0, y: 0, width: width, height: height))
            accent.recolour(memory.bindMemory(to: UInt8.self))
            return canvas.makeImage()
        }
    }
}

/// The loaded file. Every view gets copies of it that share their materials, so all heads change their colour together.
final class HeadModel: @unchecked Sendable {
    /// Read once and away from the screen.
    static let shared = Task.detached(priority: .userInitiated) { HeadModel() }

    private let head: SCNNode
    private let studio: UIImage?
    /// The light of his eyes on the glass, as it was drawn.
    private let shine: CGImage?
    private let face: [SCNMaterial]
    private let glass: [SCNMaterial]
    @MainActor private var worn = Accent.ice

    private init?() {
        guard MTLCreateSystemDefaultDevice() != nil, let file = Bundle.main.url(forResource: "Lukas", withExtension: "usdz"),
              let head = try? SCNScene(url: file).rootNode.childNode(withName: "Head", recursively: true) else { return nil }
        head.removeFromParentNode()
        head.transform = SCNMatrix4Identity
        // One unit is one of the 80 steps of the drawn face, whatever unit the reader of the file made of it.
        if let shell = head.childNode(withName: "Shell", recursively: true) {
            let width = shell.boundingBox.max.x - shell.boundingBox.min.x
            if width > 0 { let size = 62 / width; head.scale = SCNVector3(size, size, size) }
        }
        for (name, look) in Self.looks {
            head.childNode(withName: name, recursively: true)?.enumerateHierarchy { node, _ in
                for material in node.geometry?.materials ?? [] { look(material) }
            }
        }
        self.head = head
        func materials(_ name: String) -> [SCNMaterial] {
            var all: [SCNMaterial] = []
            head.childNode(withName: name, recursively: true)?.enumerateHierarchy { node, _ in all += node.geometry?.materials ?? [] }
            return all
        }
        face = materials("Face")
        glass = materials("Visor")
        shine = glass.first.flatMap { Self.picture($0.emission.contents) }
        studio = UIImage(named: "Studio")
    }

    /// SceneKit hands out what its reader of the file made of the picture.
    private static func picture(_ contents: Any?) -> CGImage? {
        switch contents {
        case let image as UIImage: return image.cgImage
        case let texture as MDLTexture: return texture.imageFromTexture()?.takeUnretainedValue()
        case let place as URL: return (try? Data(contentsOf: place)).flatMap { UIImage(data: $0)?.cgImage }
        default:
            guard let contents, CFGetTypeID(contents as CFTypeRef) == CGImage.typeID else { return nil }
            return (contents as! CGImage)
        }
    }

    @MainActor func wear(_ accent: Accent, animated: Bool) {
        guard accent != worn else { return }
        worn = accent
        let light = UIColor(hex: accent.glow)
        SCNTransaction.begin()
        SCNTransaction.animationDuration = animated ? 0.35 : 0
        for material in face { material.diffuse.contents = light; material.emission.contents = light }
        SCNTransaction.commit()
        // Without the picture the glass stays dark. Better no shine than one of the wrong colour.
        let shone = shine.flatMap { HeadPicture.recoloured($0, accent) }
        for material in glass { if let shone { material.emission.contents = shone } else { material.emission.contents = UIColor.black } }
    }

    /// The file has these values too, but not every reader keeps all of them.
    private static let looks: [(String, @Sendable (SCNMaterial) -> Void)] = [
        ("Shell", { surface($0, 0xFBF8F0, roughness: 0.42, coat: 0.55) }),
        ("Rim", { surface($0, 0xE6E2D6, roughness: 0.5) }),
        ("EarLeft", { surface($0, 0xCFCCBF, roughness: 0.48, coat: 0.3) }),
        ("EarRight", { surface($0, 0xCFCCBF, roughness: 0.48, coat: 0.3) }),
        ("Socket", { surface($0, 0xCFCCBF, roughness: 0.48, coat: 0.3) }),
        ("Stem", { surface($0, 0xA3A295, roughness: 0.34, metal: 0.75) }),
        // The light of the eyes on the glass is a picture inside the file.
        ("Visor", { surface($0, 0x0A0B09, roughness: 0.16, coat: 1) }),
        ("Bulb", { surface($0, 0xFF6A3D, roughness: 0.22, coat: 1, light: 0.42) }),
        ("Face", { surface($0, 0xA9C4FF, roughness: 0.3, light: 0.62) }),
    ]

    private static func surface(_ material: SCNMaterial, _ color: UInt32, roughness: Double, metal: Double = 0, coat: Double = 0, light: Double? = nil) {
        material.lightingModel = .physicallyBased
        material.diffuse.contents = UIColor(hex: color)
        material.roughness.contents = roughness
        material.metalness.contents = metal
        material.clearCoat.contents = coat
        material.clearCoatRoughness.contents = 0.1
        if let light {
            material.emission.contents = UIColor(hex: color)
            material.emission.intensity = light
        }
    }

    /// A new scene with its own head, light and camera.
    @MainActor func scene() -> (scene: SCNScene, head: SCNNode, camera: SCNNode) {
        let scene = SCNScene()
        scene.background.contents = UIColor.clear
        scene.lightingEnvironment.contents = studio
        scene.lightingEnvironment.intensity = 1.4

        let sun = SCNNode()
        sun.light = SCNLight()
        sun.light?.type = .directional
        sun.light?.intensity = 900
        sun.position = SCNVector3(-30, 60, 70)
        sun.look(at: SCNVector3Zero)
        scene.rootNode.addChildNode(sun)

        let camera = SCNNode()
        camera.camera = SCNCamera()
        camera.camera?.fieldOfView = 20
        camera.camera?.zNear = 10
        camera.camera?.zFar = 600
        camera.position = SCNVector3(0, 3, 236)
        scene.rootNode.addChildNode(camera)

        let copy = head.clone()
        let turn = SCNNode()
        turn.addChildNode(copy)
        scene.rootNode.addChildNode(turn)
        return (scene, turn, camera)
    }
}

private struct HeadScene: UIViewRepresentable {
    let model: HeadModel
    let expression: FaceExpression
    let thinks: Bool
    let plays: Bool
    let voice: VoiceModel?
    let still: Bool
    let accent: Accent
    let drawn: () -> Void

    func makeCoordinator() -> HeadPlayer { HeadPlayer(model, drawn: drawn) }
    func makeUIView(context: Context) -> SCNView {
        model.wear(accent, animated: false)
        context.coordinator.update(expression, thinks: thinks, plays: plays, still: still, animated: false)
        context.coordinator.talk(voice)
        return context.coordinator.view
    }
    func updateUIView(_ view: SCNView, context: Context) {
        model.wear(accent, animated: !still)
        context.coordinator.update(expression, thinks: thinks, plays: plays, still: still, animated: !still)
        context.coordinator.talk(voice)
    }
    static func dismantleUIView(_ view: SCNView, coordinator: HeadPlayer) { coordinator.stop() }
}

/// Moves one head. Nothing is drawn while he holds still, which saves the battery.
@MainActor final class HeadPlayer: NSObject, UIGestureRecognizerDelegate, SCNSceneRendererDelegate {
    let view = SCNView()
    /// Only the way into his head moves it.
    let camera: SCNNode
    private let head: SCNNode
    private let face: SCNNode?
    private let eyes: (left: SCNNode?, right: SCNNode?)
    private var expression = FaceExpression.neutral
    private var thinks = false
    private var life: Task<Void, Never>?
    private var speech: Task<Void, Never>?
    private var voice: VoiceModel?
    private var reaction: Task<Void, Never>?
    private var isHeld = false
    private var still = false
    /// Until then he looks at the finger and not around.
    private var watchesUntil = ContinuousClock.now
    private let drawn: () -> Void

    init(_ model: HeadModel, drawn: @escaping () -> Void) {
        let made = model.scene()
        self.drawn = drawn
        head = made.head
        camera = made.camera
        face = made.head.childNode(withName: "Face", recursively: true)
        eyes = (face?.childNode(withName: "EyeLeft", recursively: true), face?.childNode(withName: "EyeRight", recursively: true))
        super.init()
        view.scene = made.scene
        view.pointOfView = made.camera
        view.backgroundColor = .clear
        view.isOpaque = false
        view.antialiasingMode = .multisampling4X
        #if targetEnvironment(simulator)
        // No graphics card draws here, and the glass over the page is drawn again with every picture of him.
        view.preferredFramesPerSecond = 10
        #else
        view.preferredFramesPerSecond = 60
        #endif
        view.delegate = self
        let pull = UIPanGestureRecognizer(target: self, action: #selector(pulled))
        pull.delegate = self
        view.addGestureRecognizer(pull)
        view.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tapped)))
        Gaze.shared.add(self)
    }

    func update(_ expression: FaceExpression, thinks: Bool, plays: Bool, still: Bool, animated: Bool) {
        view.isUserInteractionEnabled = plays
        self.expression = expression
        self.thinks = thinks
        self.still = still
        if reaction == nil { show(expression, animated: animated) }
        if still { life?.cancel(); life = nil; look(0, 0, seconds: 0) } else if life == nil { life = Task { [weak self] in await self?.live() } }
    }

    /// The first drawing takes a moment. Only then may the picture go, or the place would be empty for that long.
    nonisolated func renderer(_ renderer: any SCNSceneRenderer, didRenderScene scene: SCNScene, atTime time: TimeInterval) {
        Task { @MainActor in
            guard view.delegate != nil else { return }
            view.delegate = nil
            try? await Task.sleep(for: .milliseconds(60))
            drawn()
        }
    }

    func stop() {
        life?.cancel()
        speech?.cancel()
        reaction?.cancel()
    }

    // MARK: Face

    private func show(_ expression: FaceExpression, animated: Bool = true) {
        let own = ["Mouth_" + expression.rawValue, "Brows_" + expression.rawValue]
        animate(animated ? 0.22 : 0) {
            for part in face?.childNodes ?? [] {
                guard let name = part.name else { continue }
                if name.hasPrefix("Eye") { part.opacity = expression.hasArcs ? 0 : 1 } else { part.opacity = own.contains(name) || (name == "Joy" && expression.hasArcs) ? 1 : 0 }
            }
            setEyes(expression.eyes)
        }
    }

    private func setEyes(_ eyes: (left: Double, right: Double)) {
        self.eyes.left?.scale.y = Float(eyes.left)
        self.eyes.right?.scale.y = Float(eyes.right)
    }

    // MARK: Speech

    func talk(_ voice: VoiceModel?) {
        guard self.voice !== voice else { return }
        self.voice = voice
        speech?.cancel()
        speech = nil
        if let voice { speech = Task { [weak self] in await self?.speak(voice) } }
    }

    /// The mouth opens with the loudness, the head goes along a little.
    private func speak(_ voice: VoiceModel) async {
        // His laughing mouth is a filled shape, so it can open and close.
        guard let mouth = face?.childNode(withName: "Mouth_happy", recursively: true) else { return }
        let box = mouth.boundingBox, middle = (box.min.y + box.max.y) / 2, rest = mouth.position.y
        var open = 0.0, lift = 0.0, drawn = -1.0
        func form(_ size: Double, _ lift: Double) {
            mouth.scale.y = Float(size)
            mouth.position.y = rest + middle * Float(1 - size)
            if !still { head.position.y = Float(lift) }
        }
        while !Task.isCancelled, !voice.isOver {
            try? await Task.sleep(for: .milliseconds(33))
            let loud = voice.his
            open += (loud - open) * (loud > open ? 0.6 : 0.35)
            lift += (loud - lift) * 0.14
            let now = open + lift
            // Nothing new, nothing to draw.
            guard abs(now - drawn) > 0.006 else { continue }
            drawn = now
            animate(0.05) { form(0.3 + 1.05 * open, 1.5 * lift) }
        }
        animate(0.25) { form(1, 0) }
    }

    private func blink() async {
        guard !expression.hasArcs else { return }
        animate(0.07) { setEyes((0.07, 0.07)) }
        try? await Task.sleep(for: .milliseconds(100))
        animate(0.13) { if reaction == nil { setEyes(expression.eyes) } }
    }

    // MARK: Movement

    /// The eyes go first and further, the head follows.
    private func look(_ x: Double, _ y: Double, seconds: Double = 0.55) {
        animate(seconds * 0.6) { face?.eulerAngles = SCNVector3(-y * 0.09, x * 0.11, 0) }
        guard !isHeld else { return }
        animate(seconds) { head.eulerAngles = SCNVector3(-y * 0.13, x * 0.24, -x * 0.03) }
    }

    /// Towards a finger or a key. Wide movements only for the eyes, the head follows a little later.
    func follow(_ place: CGPoint, quickly: Bool) {
        guard !still, !isHeld, isOnScreen, let window = view.window else { return }
        let middle = view.convert(CGPoint(x: view.bounds.midX, y: view.bounds.midY), to: window)
        let x = tanh((place.x - middle.x) / 150), y = tanh((middle.y - place.y) / 210)
        watchesUntil = .now + .seconds(2.2)
        animate(quickly ? 0.1 : 0.16) { face?.eulerAngles = SCNVector3(-y * 0.2, x * 0.24, 0) }
        animate(quickly ? 0.24 : 0.36) { head.eulerAngles = SCNVector3(-y * 0.24, x * 0.4, -x * 0.05) }
    }

    private var isOnScreen: Bool {
        guard let window = view.window else { return false }
        return window.bounds.intersects(view.convert(view.bounds, to: window))
    }

    private func live() async {
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(thinks ? Double.random(in: 0.9...1.7) : Double.random(in: 1.8...3.6)))
            // Behind another page he rests.
            guard !Task.isCancelled else { return }
            guard isOnScreen, !isHeld, !isCovered, ContinuousClock.now > watchesUntil else { continue }
            if thinks { look(.random(in: -1...1), .random(in: -0.2...1)) }
            else if Int.random(in: 0..<3) == 0 { look(.random(in: -0.8...0.8), .random(in: -0.5...0.6), seconds: 0.8) }
            else { look(0, 0, seconds: 0.8) }
            if Int.random(in: 0..<3) > 0 { await blink() }
        }
    }

    /// A sheet lies over his page. The page stays in the window then.
    private var isCovered: Bool {
        var part: UIResponder? = view
        while let now = part, !(now is UIViewController) { part = now.next }
        return (part as? UIViewController)?.presentedViewController != nil
    }

    private func animate(_ seconds: Double, _ change: () -> Void) {
        SCNTransaction.begin()
        SCNTransaction.animationDuration = seconds
        SCNTransaction.animationTimingFunction = CAMediaTimingFunction(name: .easeInEaseOut)
        change()
        SCNTransaction.commit()
    }

    // MARK: Play

    @objc private func pulled(_ pull: UIPanGestureRecognizer) {
        switch pull.state {
        case .began, .changed:
            isHeld = true
            let way = pull.translation(in: view), size = max(view.bounds.width, 1)
            // The further he is turned, the harder it gets.
            head.eulerAngles = SCNVector3(0.7 * tanh(way.y / size), 1.25 * tanh(1.3 * way.x / size), 0)
        default:
            isHeld = false
            let back = CASpringAnimation(keyPath: "eulerAngles")
            back.fromValue = NSValue(scnVector3: head.eulerAngles)
            back.toValue = NSValue(scnVector3: SCNVector3Zero)
            back.damping = 9
            back.stiffness = 90
            back.duration = back.settlingDuration
            head.eulerAngles = SCNVector3Zero
            head.addAnimation(back, forKey: "back")
        }
    }

    @objc private func tapped() {
        reaction?.cancel()
        reaction = Task { [weak self] in
            self?.show(.wink)
            try? await Task.sleep(for: .seconds(1.1))
            guard let self, !Task.isCancelled else { return }
            reaction = nil
            show(expression)
        }
    }

    /// Only sideways, so the page can still be scrolled over the head.
    func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
        guard let pull = recognizer as? UIPanGestureRecognizer else { return true }
        let way = pull.velocity(in: view)
        return abs(way.x) > abs(way.y)
    }
}
