// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import Metal
import ModelIO
import SceneKit
import SceneKit.ModelIO
import SwiftUI

extension EnvironmentValues {
    @Entry var chatReaction: FaceExpression? = nil
}

/// Only the portrait on the start page looks towards the two counters.
struct BentoAttention: Equatable {
    let active: Bool
    let seesTiles: Bool
    let jobs: Int?
    let decisions: Int?
    let working: Bool
}

/// Lukas' head as a 3D model (scripts/head.mjs). He blinks, looks around while he thinks and changes
/// from one expression to the next. Large heads turn with the finger and do something else at every tap.
struct HeadView: View {
    var expression: FaceExpression = .neutral
    var thinks = false
    var plays = false
    var bento: BentoAttention? = nil
    /// Looks after the finger. The small head beside an answer keeps its eyes on its work.
    var follows = true
    var onStage = false
    var greeting = false
    /// The conversation he moves his mouth to.
    var voice: VoiceModel?
    /// Somebody strokes him. Once per hand that is laid on him.
    var stroked: (() -> Void)?
    @State private var model: HeadModel?
    @State private var rendered = false
    @State private var opening = false
    @State private var awake = false
    @State private var blending = false
    @State private var revealed = false
    @Environment(\.chatReaction) private var chatReaction
    @Environment(\.accessibilityReduceMotion) private var still

    var body: some View {
        let expression = chatReaction ?? self.expression
        let accent = Look.shared.accent
        // A live SCNView must be drawable to report its first frame. Keep
        // the animated face in front of it, in the very same moving frame.
        let ready = rendered && (!greeting || awake || still)
        ZStack {
            if let model {
                GeometryReader { space in
                    let room = plays ? HeadPlayer.room : 1
                    HeadScene(model: model, expression: expression, thinks: thinks, plays: plays, follows: follows, bento: bento, voice: voice,
                              still: still, accent: accent, onStage: onStage, greeting: greeting, revealed: revealed, stroked: stroked) {
                        rendered = true
                    }
                    .frame(width: space.size.width * room, height: space.size.height * room)
                    .position(x: space.size.width / 2, y: space.size.height / 2)
                }
            }
            if !revealed {
                Group {
                    if onStage && !still && (greeting || expression == .sleepy) {
                        WakingFace(accent: accent, opening: opening)
                    } else {
                        Image(uiImage: HeadPicture.of(expression, accent)).resizable()
                            .contentTransition(.opacity)
                    }
                }
                .allowsHitTesting(false)
                .opacity(blending ? 0 : 1)
            }
        }
        .modifier(GreetingMotion(active: greeting && !still))
        .onChange(of: greeting) { _, speaking in
            guard speaking, !still else { return }
            withAnimation(.easeInOut(duration: 0.42), completionCriteria: .removed) {
                opening = true
            } completion: { awake = true }
        }
        .onChange(of: ready) { _, available in
            guard available, !blending else { return }
            if onStage && !still { StartupProbe.shared.mark(.blending) }
            withAnimation(onStage && !still ? .easeInOut(duration: 0.18) : nil, completionCriteria: .removed) {
                blending = true
            } completion: {
                revealed = true
                StartupProbe.shared.mark(.visible)
            }
        }
        .aspectRatio(1, contentMode: .fit)
        .background {
            if plays { GeometryReader { shadow($0.size.width) } }
        }
        .task {
            let probe = StartupProbe.shared
            guard !probe.picturesOnly else { return }
            await probe.waitForDisplay()
            guard !Task.isCancelled else { return }
            probe.mark(.load)
            let loaded = await HeadModel.shared.value
            guard !Task.isCancelled else { return }
            // Only the home portrait keeps its complete picture if both 3D finishes failed.
            let portrait = bento != nil && loaded?.canShowBento == false ? nil : loaded
            probe.mark(portrait == nil ? .unavailable : .loaded)
            model = portrait
        }
        .accessibilityHidden(true)
    }

    private func shadow(_ size: CGFloat) -> some View {
        Ellipse().fill(.black.opacity(0.22)).frame(width: size * 0.52, height: size * 0.05).blur(radius: size * 0.03)
            .position(x: size / 2, y: size * 0.93)
    }
}

/// The two bundled renders share a camera. Reveal the open eyes vertically
/// and the smile from the centre without dissolving the shell or the antenna.
private struct WakingFace: View {
    let accent: Accent
    let opening: Bool

    var body: some View {
        Image(uiImage: HeadPicture.of(.sleepy, accent)).resizable()
            .overlay {
                Image(uiImage: HeadPicture.of(.happy, accent)).resizable()
                    .mask {
                        GeometryReader { area in
                            let w = area.size.width, h = area.size.height
                            // Normalised visor regions in the 512 px head artwork.
                            RoundedRectangle(cornerRadius: h * 0.03)
                                .frame(width: w * 0.53, height: h * 0.174)
                                .scaleEffect(x: 1, y: opening ? 1 : 0, anchor: UnitPoint(x: 0.5, y: 0.63))
                                .position(x: w * 0.5, y: h * 0.51)
                            Capsule()
                                .frame(width: w * 0.35, height: h * 0.15)
                                .scaleEffect(x: opening ? 1 : 0, y: 1)
                                .position(x: w * 0.51, y: h * 0.674)
                        }
                    }
            }
    }
}

/// Keep a single transform outside both renderers, including during handoff.
/// The shadow stays on the ground. Skip and Reduce Motion end the gesture.
private struct GreetingMotion: ViewModifier {
    let active: Bool
    @State private var tilt = 0.0
    @State private var lift: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var still

    func body(content: Content) -> some View {
        content
            .rotationEffect(.degrees(tilt), anchor: UnitPoint(x: 0.5, y: 0.56))
            .offset(y: lift)
            .task(id: active) {
                guard active else {
                    withAnimation(still ? nil : .easeOut(duration: 0.28)) { tilt = 0; lift = 0 }
                    return
                }
                // A gentle rise, a listening tilt and a return to centre.
                for (seconds, angle, height) in [(0.62, -2.2, -3.0), (0.86, 1.6, -6.0), (0.94, 0.0, 0.0)] {
                    guard !Task.isCancelled else { return }
                    withAnimation(.easeInOut(duration: seconds)) { tilt = angle; lift = CGFloat(height) }
                    do { try await Task.sleep(for: .seconds(seconds)) } catch { return }
                }
            }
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
    /// Read once and away from the screen. The phone still opens the app at that moment: reading the file and
    /// building the drawing programs for it held up that animation, and the page stood there half faded in.
    /// The picture of his head takes his place until then.
    static let shared = Task.detached(priority: .utility) { () -> HeadModel? in
        try? await Task.sleep(for: .milliseconds(900))
        guard let model = HeadModel() else { return nil }
        model.warm()
        return model
    }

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
        firstRig = makeRig()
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
    private static let housing: [(String, @Sendable (SCNMaterial) -> Void)] = [
        ("Shell", { surface($0, 0xFBF8F0, roughness: 0.42, coat: 0.55) }),
        ("Rim", { surface($0, 0xE6E2D6, roughness: 0.5) }),
        ("EarLeft", { surface($0, 0xCFCCBF, roughness: 0.48, coat: 0.3) }),
        ("EarRight", { surface($0, 0xCFCCBF, roughness: 0.48, coat: 0.3) }),
        ("Socket", { surface($0, 0xCFCCBF, roughness: 0.48, coat: 0.3) }),
        ("Stem", { surface($0, 0xA3A295, roughness: 0.34, metal: 0.75) }),
        ("Bulb", { surface($0, 0xFF6A3D, roughness: 0.22, coat: 1, light: 0.42) }),
    ]

    private static let looks: [(String, @Sendable (SCNMaterial) -> Void)] = housing + [
        // The light of the eyes on the glass is a picture inside the file.
        ("Visor", { surface($0, 0x0A0B09, roughness: 0.16, coat: 1) }),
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

    // Chosen once by the detached loader, before any view can consume the model.
    private enum HousingFinish: Sendable { case studio, blinn, picture }
    private var bentoFinish = HousingFinish.studio
    fileprivate var canShowBento: Bool { bentoFinish != .picture }

    /// Validate the tile on the existing warm-up render, before the head moves or the camera widens.
    private func warm() {
        #if !targetEnvironment(simulator)
        let renderer = SCNRenderer(device: nil, options: nil)
        func preview(_ finish: HousingFinish) -> Bool? {
            let made = makeRig()
            Self.opaqueHousing(in: made.body, finish: finish)
            // The USDZ contains all expressions at once. Keep the centre of the visor clear.
            for part in made.body.childNode(withName: "Face", recursively: true)?.childNodes ?? [] {
                part.isHidden = !["EyeLeft", "EyeRight", "Mouth_happy"].contains(part.name ?? "")
            }
            renderer.scene = made.scene
            renderer.pointOfView = made.camera
            let image = renderer.snapshot(atTime: 0, with: CGSize(width: 96, height: 96), antialiasingMode: .multisampling4X)
            return Self.hasHousingAndVisor(image)
        }
        // An unavailable readback alone is no reason to disable live animation.
        if preview(.studio) == false {
            bentoFinish = preview(.blinn) == false ? .picture : .blinn
        }
        #endif
    }

    /// Sample the front-facing model on transparent pixels, independently of the user's tile colour.
    /// The side bands sit outside the visor. The bridge above it excludes a pair of detached ears.
    private static func hasHousingAndVisor(_ image: UIImage) -> Bool? {
        guard let source = image.cgImage, let space = CGColorSpace(name: CGColorSpace.sRGB) else { return nil }
        let side = 96
        var pixels = [UInt8](repeating: 0, count: side * side * 4)
        return pixels.withUnsafeMutableBytes { memory -> Bool? in
            guard let canvas = CGContext(data: memory.baseAddress, width: side, height: side, bitsPerComponent: 8,
                                         bytesPerRow: side * 4, space: space,
                                         bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue | CGBitmapInfo.byteOrder32Big.rawValue)
            else { return nil }
            canvas.draw(source, in: CGRect(x: 0, y: 0, width: side, height: side))
            let rgba = memory.bindMemory(to: UInt8.self)
            func covers(_ columns: Range<Int>, _ rows: Range<Int>, dark: Bool = false) -> Bool {
                var matching = 0
                for y in rows {
                    for x in columns {
                        let i = (y * side + x) * 4
                        guard rgba[i + 3] >= 220 else { continue }
                        let low = min(rgba[i], rgba[i + 1], rgba[i + 2])
                        let high = max(rgba[i], rgba[i + 1], rgba[i + 2])
                        let matches = dark ? high < 135 : (low >= 115 && high - low <= 58)
                        if matches { matching += 1 }
                    }
                }
                // Allow shaded edges and specular highlights, but not a single glint.
                return matching * 4 >= columns.count * rows.count
            }
            // Accept either vertical orientation of the snapshot.
            return covers(12..<16, 40..<56) && covers(80..<84, 40..<56)
                && (covers(40..<56, 25..<29) || covers(40..<56, 67..<71))
                && covers(44..<52, 40..<56, dark: true)
        }
    }

    typealias Rig = (scene: SCNScene, head: SCNNode, body: SCNNode, camera: SCNNode)
    // The detached loader builds the first rig before publishing this model.
    // Once published, only the main actor consumes it or creates more rigs.
    private var firstRig: Rig?

    @MainActor func scene(bento: Bool = false) -> Rig {
        let rig = firstRig ?? makeRig()
        firstRig = nil
        if bento { Self.opaqueHousing(in: rig.body, finish: bentoFinish) }
        return rig
    }

    /// Only the space around the model should reveal the tile. The cloned nodes
    /// share geometry with other portraits, so replace it locally before assigning
    /// solid materials. Leave the visor texture and accent-driven face attached.
    private static func opaqueHousing(in body: SCNNode, finish: HousingFinish) {
        let details: [(String, @Sendable (SCNMaterial) -> Void)] = [
            ("Dot0", { surface($0, 0x8D8C80, roughness: 0.7) }),
            ("Dot1", { surface($0, 0x8D8C80, roughness: 0.7) }),
            ("Dot2", { surface($0, 0x8D8C80, roughness: 0.7) }),
        ]
        for (name, applySurface) in housing + details {
            guard let part = body.childNode(withName: name, recursively: true) else { continue }
            part.enumerateHierarchy { node, _ in
                node.opacity = 1
                guard let geometry = node.geometry?.copy() as? SCNGeometry else { return }
                let material = SCNMaterial()
                applySurface(material)
                if finish == .blinn {
                    // This finish needs no environment map. Keep the original ivory and
                    // orange even in shadow, with modelling from the rig's directional light.
                    material.lightingModel = .blinn
                    material.emission.contents = material.diffuse.contents
                    material.emission.intensity = 0.48
                    material.diffuse.intensity = 0.52
                    material.specular.contents = UIColor(white: 0.24, alpha: 1)
                    material.shininess = 0.4
                }
                material.transparent.contents = UIColor.white
                material.transparencyMode = .aOne
                material.transparency = 1
                material.blendMode = .replace
                material.readsFromDepthBuffer = true
                material.writesToDepthBuffer = true
                geometry.materials = [material]
                node.geometry = geometry
            }
        }
    }

    private func makeRig() -> Rig {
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

        // Looking and playing move different nodes, so neither has to wait for the other.
        let turn = SCNNode(), body = SCNNode()
        body.addChildNode(head.clone())
        turn.addChildNode(body)
        scene.rootNode.addChildNode(turn)
        return (scene, turn, body, camera)
    }
}

private struct HeadScene: UIViewRepresentable {
    let model: HeadModel
    let expression: FaceExpression
    let thinks: Bool
    let plays: Bool
    let follows: Bool
    let bento: BentoAttention?
    let voice: VoiceModel?
    let still: Bool
    let accent: Accent
    let onStage: Bool
    let greeting: Bool
    let revealed: Bool
    let stroked: (() -> Void)?
    let drawn: () -> Void

    func makeCoordinator() -> HeadPlayer {
        StartupProbe.shared.mark(.build)
        let player = HeadPlayer(model, deferScene: onStage, bento: bento != nil, drawn: drawn)
        StartupProbe.shared.mark(.built)
        return player
    }
    func makeUIView(context: Context) -> SCNView {
        model.wear(accent, animated: false)
        context.coordinator.roundEyes = context.environment.chatReaction == .sad
        context.coordinator.update(expression, thinks: thinks, plays: plays, still: still, animated: false, waiting: onStage && !revealed, greeting: greeting, bento: bento)
        context.coordinator.talk(voice)
        context.coordinator.stroked = stroked
        context.coordinator.follows = follows
        if onStage { context.coordinator.prepareStage() }
        return context.coordinator.view
    }
    func updateUIView(_ view: SCNView, context: Context) {
        model.wear(accent, animated: !still)
        context.coordinator.roundEyes = context.environment.chatReaction == .sad
        context.coordinator.update(expression, thinks: thinks, plays: plays, still: still, animated: !still, waiting: onStage && !revealed, greeting: greeting, bento: bento)
        context.coordinator.talk(voice)
        context.coordinator.stroked = stroked
        context.coordinator.follows = follows
    }
    static func dismantleUIView(_ view: SCNView, coordinator: HeadPlayer) { coordinator.stop() }
}

/// Moves one head. Nothing is drawn while he holds still, which saves the battery.
@MainActor final class HeadPlayer: NSObject, UIGestureRecognizerDelegate, SCNSceneRendererDelegate {
    let view = SCNView()
    /// Only the way into his head moves it.
    let camera: SCNNode
    /// How much larger the picture of a playing head is than its place.
    static let room: CGFloat = 1.3
    private let head: SCNNode
    private let body: SCNNode
    private let parts: [Part]
    private var gaze = SIMD2(0.0, 0.0)
    var roundEyes = false
    private var isBlinking = false
    private var greeting = false
    private var waiting = false
    /// What he did at the last taps, and when.
    private var played: [String] = []
    private var taps: [ContinuousClock.Instant] = []
    private var move: (kind: HeadMove, side: Double, start: HeadMove.Pose, began: ContinuousClock.Instant)?
    private var expression = FaceExpression.neutral
    private var thinks = false
    private var life: Task<Void, Never>?
    private var speech: Task<Void, Never>?
    private var voice: VoiceModel?
    private var reaction: Task<Void, Never>?
    private var isHeld = false
    var stroked: (() -> Void)?
    var follows = true
    private var hand = StrokeSense()
    private var enjoys = false
    private let purr = UIImpactFeedbackGenerator(style: .soft)
    private var still = false
    private var trackingFinger = false
    private var bento: BentoAttention?
    private var turnAfterEyes: Task<Void, Never>?
    private var returnToCenter: Task<Void, Never>?
    /// Idle motion stays out of the way of typing and recent gestures.
    private var watchesUntil = ContinuousClock.now
    private let drawn: () -> Void

    /// An eye, a lid, a brow or a mouth. It opens and closes itself, and its place glides over the glass.
    private struct Part {
        let name: String
        let node: SCNNode
        let place = SCNNode()
        let middle: SIMD2<Double>
        let half: SIMD2<Double>
        /// One step of the drawn face in the unit of the file.
        let unit: Double

        @MainActor init(_ node: SCNNode, in face: SCNNode, unit: Double) {
            name = node.name ?? ""
            self.node = node
            self.unit = unit
            let box = node.boundingBox, at = node.position
            middle = SIMD2(Double(at.x) + Double(box.min.x + box.max.x) / 2, Double(at.y) + Double(box.min.y + box.max.y) / 2) / unit
            half = SIMD2(Double(box.max.x - box.min.x), Double(box.max.y - box.min.y)) / 2 / unit
            face.addChildNode(place)
            place.addChildNode(node)
        }

        @MainActor func look(_ gaze: SIMD2<Double>) {
            // The mouth goes along less than the eyes.
            let slide = FaceSlide(middle: middle, half: half, gaze: name.hasPrefix("Mouth") ? gaze * 0.6 : gaze), at = slide.position * unit
            place.position = SCNVector3(at.x, at.y, at.z)
            place.orientation = SCNQuaternion(slide.turn.x, slide.turn.y, slide.turn.z, slide.turn.w)
        }
    }

    private var waitingScene: SCNScene?

    init(_ model: HeadModel, deferScene: Bool = false, bento: Bool = false, drawn: @escaping () -> Void) {
        let made = model.scene(bento: bento)
        self.drawn = drawn
        head = made.head
        body = made.body
        camera = made.camera
        let shell = made.head.childNode(withName: "Shell", recursively: true)?.boundingBox
        let unit = shell.map { Double($0.max.x - $0.min.x) / 62 } ?? 1
        parts = made.head.childNode(withName: "Face", recursively: true).map { face in face.childNodes.map { Part($0, in: face, unit: unit > 0 ? unit : 1) } } ?? []
        super.init()
        if deferScene {
            waitingScene = made.scene
        } else {
            view.scene = made.scene
            view.pointOfView = made.camera
            view.delegate = self
        }
        view.backgroundColor = .clear
        view.isOpaque = false
        view.antialiasingMode = .multisampling4X
        #if targetEnvironment(simulator)
        // No graphics card draws here, and the glass over the page is drawn again with every picture of him.
        view.preferredFramesPerSecond = 10
        #else
        view.preferredFramesPerSecond = 60
        #endif
        let pull = UIPanGestureRecognizer(target: self, action: #selector(pulled))
        pull.delegate = self
        view.addGestureRecognizer(pull)
        view.addGestureRecognizer(UITapGestureRecognizer(target: self, action: #selector(tapped(_:))))
        Gaze.shared.add(self)
    }

    // Warm GPU resources before presenting the welcome scene. Keep the
    // synchronous path for BrainDive which inspects its scene immediately.
    func prepareStage() {
        guard let scene = waitingScene else { return }
        view.prepare([scene], completionHandler: { [weak self] success in
            Task { @MainActor [weak self] in
                guard let self, let ready = self.waitingScene else { return }
                self.waitingScene = nil
                guard success else {
                    StartupProbe.shared.mark(.unavailable)
                    self.view.isUserInteractionEnabled = false
                    self.stop()
                    return
                }
                StartupProbe.shared.mark(.prepared)
                self.view.pointOfView = self.camera
                self.view.delegate = self
                self.view.scene = ready
                self.view.setNeedsDisplay()
            }
        })
    }

    func update(_ expression: FaceExpression, thinks: Bool, plays: Bool, still: Bool, animated: Bool,
                waiting: Bool = false, greeting: Bool = false, bento: BentoAttention? = nil) {
        let previous = self.bento
        self.bento = bento
        let paused = waiting || bento?.active == false
        self.waiting = paused
        self.greeting = greeting
        view.isUserInteractionEnabled = plays && !paused
        if plays { camera.camera?.fieldOfView = 2 * atan(Self.room * tan(10 * .pi / 180)) * 180 / .pi }
        self.expression = expression
        self.thinks = thinks
        self.still = still
        if reaction == nil && (!animated || shown != expression) { show(expression, animated: animated && !waiting) }
        if still || paused {
            life?.cancel()
            life = nil
            trackingFinger = false
            cancelGlance()
            if still || bento != nil { look(0, 0, seconds: 0) }
        } else if life == nil {
            life = Task { [weak self] in await self?.live() }
        } else if let previous, let bento, previous != bento {
            noticeChange(from: previous, to: bento)
        }
    }

    /// The first drawing takes a moment. Only then may the picture go, or the place would be empty for that long.
    nonisolated func renderer(_ renderer: any SCNSceneRenderer, didRenderScene scene: SCNScene, atTime time: TimeInterval) {
        let instant = CACurrentMediaTime()
        Task { @MainActor in
            guard view.delegate != nil else { return }
            view.delegate = nil
            StartupProbe.shared.mark(.firstRender, at: instant)
            drawn()
        }
    }

    func stop() {
        cancelGlance()
        waitingScene = nil
        view.delegate = nil
        life?.cancel()
        speech?.cancel()
        reaction?.cancel()
    }

    // MARK: Face

    private var shown = FaceExpression.neutral

    private func show(_ expression: FaceExpression, animated: Bool = true) {
        shown = expression
        animate(animated ? 0.22 : 0) { form(expression) }
    }

    /// `open` closes his eyes a little more than the expression does.
    private func form(_ expression: FaceExpression, open: Double = 1, lids: Bool = false) {
        let eyes = expression.eyes, forms = expression.forms
        var visible: Set<String> = ["Mouth_" + expression.rawValue, "Brows_" + expression.rawValue]
        for (side, form, size) in [("Left", forms.left, eyes.left), ("Right", forms.right, eyes.right)] {
            visible.insert((lids && form == .eye ? .lid : form).rawValue + side)
            guard let eye = part("Eye" + side) else { continue }
            let tender = roundEyes && expression == .sad
            eye.scale.y = Float((tender ? 1.03 : size) * open)
            // What gets lower gets wider, like something soft.
            eye.scale.x = Float((tender ? 1.34 : 1) + 0.12 * (1 - open))
            if tender {
                catchlights(on: eye).opacity = 1
            } else {
                eye.childNode(withName: "Catchlights", recursively: false)?.opacity = 0
            }
        }
        for part in parts { part.node.opacity = visible.contains(part.name) ? 1 : 0 }
    }

    /// Fit a round pupil and two reflections to the model's eye. All three move and blink
    /// with the eye. Each scene owns these nodes, so another chat cannot inherit the expression.
    private func catchlights(on eye: SCNNode) -> SCNNode {
        if let made = eye.childNode(withName: "Catchlights", recursively: false) { return made }
        let box = eye.boundingBox, width = box.max.x - box.min.x
        let group = SCNNode()
        group.name = "Catchlights"
        group.position = SCNVector3((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, box.max.z)
        func spot(_ radius: Float, _ x: Float, _ y: Float, _ z: Float, _ color: UIColor) {
            let shape = SCNSphere(radius: CGFloat(radius * width))
            let surface = SCNMaterial()
            surface.lightingModel = .constant
            surface.diffuse.contents = color
            shape.materials = [surface]
            let dot = SCNNode(geometry: shape)
            dot.scale = SCNVector3(1, 1.27, 0.08)
            dot.position = SCNVector3(x * width, y * width, z * width)
            group.addChildNode(dot)
        }
        spot(0.39, 0, 0.04, 0.01, UIColor(hex: 0x101C31))
        spot(0.14, -0.13, 0.23, 0.05, .white)
        spot(0.065, 0.17, -0.12, 0.05, .white)
        eye.addChildNode(group)
        return group
    }

    private func part(_ name: String) -> SCNNode? { parts.first { $0.name == name }?.node }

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
        guard let mouth = part("Mouth_happy") else { return }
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

    /// Quickly down, a moment closed, slower up again. Closed eyes are lids of their own.
    private func blink() async {
        guard !isBlinking, reaction == nil, shown.forms.left == .eye || shown.forms.right == .eye else { return }
        isBlinking = true
        defer { isBlinking = false }
        let twice = Int.random(in: 0..<6) == 0
        for _ in 0..<(twice ? 2 : 1) {
            let now = shown
            for (seconds, open, lids) in [(0.075, 0.3, false), (0.03, 0.3, true), (0.05, 0.3, true), (0.035, 0.34, false), (0.17, 1, false)] {
                // A new expression or a tap ends it.
                guard shown == now, reaction == nil, !Task.isCancelled else { break }
                animate(seconds) { form(now, open: open, lids: lids) }
                try? await Task.sleep(for: .seconds(seconds))
            }
        }
        if reaction == nil { animate(0.1) { form(shown) } }
    }

    // MARK: Movement

    private func cancelGlance() {
        turnAfterEyes?.cancel()
        turnAfterEyes = nil
        returnToCenter?.cancel()
        returnToCenter = nil
    }

    private var freeToLook: Bool {
        !waiting && !still && !trackingFinger && !isHeld && reaction == nil &&
            isOnScreen && !isCovered && ContinuousClock.now > watchesUntil
    }

    private func noticeChange(from old: BentoAttention, to new: BentoAttention) {
        guard old.active, old.seesTiles, new.seesTiles, freeToLook else { return }
        // A first load establishes a baseline, it isn't an incoming approval.
        let right = old.decisions != nil && new.decisions != nil && old.decisions != new.decisions
        let left = old.jobs != nil && new.jobs != nil && old.jobs != new.jobs
        guard right || left || old.working != new.working else { return }
        cancelGlance()
        look(right ? 0.18 : -0.88, -0.96, seconds: 0.42)
        restGaze(for: .milliseconds(1040))
    }

    /// Keep idle glances out of the hold and the whole return (eyes, then head).
    private func restGaze(for duration: Duration) {
        returnToCenter?.cancel()
        let deadline = ContinuousClock.now + duration
        watchesUntil = deadline + .milliseconds(470)
        returnToCenter = Task { [weak self] in
            do { try await Task.sleep(until: deadline, clock: .continuous) } catch { return }
            guard let self, !Task.isCancelled, self.bento?.active == true, !self.waiting,
                  !self.still, !self.trackingFinger, !self.isHeld else { return }
            self.look(0, 0, seconds: 0.38)
        }
    }

    /// The face lives on the curved display. Move the eyes first, then turn the shell.
    private func look(_ x: Double, _ y: Double, seconds: Double = 0.55) {
        turnAfterEyes?.cancel()
        let inTile = bento != nil
        animate(seconds * (inTile ? 0.34 : 0.6)) {
            turnEyes(x * (inTile ? 4.7 : 2.75), y * (inTile ? 3.4 : 2.2))
        }
        guard !isHeld else { return }
        if inTile && seconds > 0 {
            turnAfterEyes = Task { [weak self] in
                do { try await Task.sleep(for: .milliseconds(90)) } catch { return }
                guard let self, !self.isHeld, !self.trackingFinger, !self.waiting, !self.still else { return }
                self.turn(x, y, seconds: seconds)
            }
        } else {
            turn(x, y, seconds: seconds)
        }
    }

    private func turn(_ x: Double, _ y: Double, seconds: Double) {
        animate(seconds) {
            head.eulerAngles = SCNVector3(-y * 0.13, x * 0.24, -x * 0.03)
            leanInTile(x, y)
        }
    }

    /// Translate the actual node inside the oversized camera viewport.
    /// Keep the neutral pose accessible and never move the touch surface.
    private func leanInTile(_ x: Double, _ y: Double) {
        guard bento != nil else { return }
        head.position.x = still ? 0 : Float(3.2 * tanh(x))
        head.position.y = still ? 0 : Float(2.4 * tanh(y))
    }

    private func turnEyes(_ x: Double, _ y: Double) {
        gaze = SIMD2(x, y)
        for part in parts { part.look(gaze) }
    }

    /// Towards a finger, or calmly towards the keys. Wide movements only for the eyes, the head follows a little later.
    func follow(_ place: CGPoint, calmly: Bool) {
        guard follows, !waiting, !still, !isHeld, isOnScreen, let window = view.window else { return }
        if bento != nil {
            // Tap reactions animate the body independently. A new finger still owns the gaze.
            guard !isCovered, reaction == nil || !calmly else { return }
            cancelGlance()
        }
        let middle = view.convert(CGPoint(x: view.bounds.midX, y: view.bounds.midY), to: window)
        let x = tanh((place.x - middle.x) / 150), y = tanh((middle.y - place.y) / 210)
        trackingFinger = !calmly
        watchesUntil = .now + .seconds(calmly ? 1.1 : 0.3)
        animate(calmly ? 0.42 : 0.16) { turnEyes(x * 5, y * 3.5) }
        animate(calmly ? 0.85 : 0.36) {
            head.eulerAngles = SCNVector3(-y * 0.24, x * 0.4, -x * 0.05)
            leanInTile(Double(x), Double(y))
        }
    }

    func releaseFinger(cancelled: Bool) {
        guard trackingFinger else { return }
        trackingFinger = false
        if !cancelled, bento?.active == true, !waiting, !still, !isHeld, isOnScreen, !isCovered {
            restGaze(for: .milliseconds(1600))
            return
        }
        watchesUntil = .now + .milliseconds(450)
        // The pan recognizer owns the head during a drag. look() still centres the eyes.
        look(0, 0, seconds: still ? 0 : 0.26)
    }

    private var isOnScreen: Bool {
        guard let window = view.window else { return false }
        return window.bounds.intersects(view.convert(view.bounds, to: window))
    }

    private func live() async {
        // Start from the straight-ahead pose of the greeting illustration.
        // Never replay the welcome gesture over sign-in or a finger gesture.
        if greeting && !still && !Task.isCancelled && !trackingFinger && !isHeld && reaction == nil && ContinuousClock.now > watchesUntil {
            look(0.23, 0.12, seconds: 0.42)
            try? await Task.sleep(for: .milliseconds(440))
            guard !Task.isCancelled else { return }
            if !trackingFinger && !isHeld && reaction == nil && ContinuousClock.now > watchesUntil {
                look(0, 0, seconds: 0.38)
                if greeting && isOnScreen && !isCovered { await blink() }
            }
        }
        var side = Bool.random() ? 1.0 : -1.0
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(thinks ? Double.random(in: 0.9...1.7) : Double.random(in: 1.8...3.6)))
            // Behind another page he rests.
            guard !Task.isCancelled else { return }
            guard freeToLook else { continue }
            if bento != nil {
                if Int.random(in: 0..<4) != 0 {
                    look(side * .random(in: 0.62...0.98), .random(in: -0.28...0.30), seconds: 0.46)
                    side = -side
                    try? await Task.sleep(for: .seconds(Double.random(in: 0.85...1.48)))
                    guard !Task.isCancelled, freeToLook else { continue }
                }
                look(0, 0, seconds: 0.44)
                if Bool.random() { await blink() }
                continue
            }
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
            cancelGlance()
            isHeld = true
            if pull.state == .began {
                if bento != nil {
                    trackingFinger = false
                    animate(0.16) { turnEyes(0, 0); leanInTile(0, 0) }
                }
                hand = StrokeSense()
                purr.prepare()
            }
            let way = pull.translation(in: view), size = max(view.bounds.width / Self.room, 1)
            let isNew = hand.move(to: way.x / size, at: CACurrentMediaTime())
            if isNew { purr.impactOccurred(intensity: 0.5) }
            if hand.isStroking, !enjoys { enjoy() }
            if enjoys {
                // He leans into the hand.
                animate(0.18) { head.eulerAngles = SCNVector3(0.1, 0.16 * tanh(way.x / size), -0.2 * tanh(way.x / size)) }
            } else {
                // The further he is turned, the harder it gets.
                head.eulerAngles = SCNVector3(0.7 * tanh(way.y / size), 1.25 * tanh(1.3 * way.x / size), 0)
            }
        default:
            isHeld = false
            if enjoys { enjoys = false; reaction = Task { [weak self] in await self?.enjoyedIt() } }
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

    /// He closes his eyes. Whoever was sad gets there slowly.
    private func enjoy() {
        enjoys = true
        reaction?.cancel()
        body.removeAction(forKey: "play")
        move = nil
        stroked?()
        let wasDown = expression == .sad || expression == .frustrated
        reaction = Task { [weak self] in
            self?.show(.sleepy)
            try? await Task.sleep(for: .seconds(wasDown ? 1.6 : 0.5))
            guard !Task.isCancelled else { return }
            self?.show(wasDown ? .happy : .delighted)
        }
    }

    /// The good feeling stays on his face for a moment.
    private func enjoyedIt() async {
        show(.happy)
        try? await Task.sleep(for: .seconds(4))
        guard !Task.isCancelled else { return }
        reaction = nil
        show(expression)
    }

    @objc private func tapped(_ tap: UITapGestureRecognizer) {
        let now = ContinuousClock.now
        taps = taps.filter { now - $0 < .seconds(2.5) } + [now]
        let next: HeadMove
        if bento != nil {
            let choices: [HeadMove] = [.wink, .shy, .nods, .giggle]
            next = choices.filter { $0.name != played.last }.randomElement() ?? .wink
        } else {
            next = HeadMove.next(after: played, quick: taps.count, chance: .random(in: 0..<1), mood: expression)
        }
        // Dizzy already: he shakes it off first.
        if next == .dizzy, move?.kind == .dizzy, reaction != nil { return }
        played = played.suffix(3) + [next.name]
        UIImpactFeedbackGenerator(style: .soft).impactOccurred()
        if !still {
            let start = move.map { $0.kind.pose(after: (now - $0.began) / .seconds(1), side: $0.side, start: $0.start) } ?? .init()
            let side = tap.location(in: view).x < view.bounds.midX ? 1.0 : -1.0
            move = (next, side, start, now)
            body.removeAction(forKey: "play")
            body.runAction(Self.action(next, side: side, start: start), forKey: "play")
        }
        reaction?.cancel()
        reaction = Task { [weak self] in
            var passed = 0.0
            for (at, face) in next.faces {
                try? await Task.sleep(for: .seconds(at - passed))
                guard !Task.isCancelled else { return }
                passed = at
                self?.show(face)
            }
            try? await Task.sleep(for: .seconds(next.seconds - passed))
            guard let self, !Task.isCancelled else { return }
            reaction = nil
            move = nil
            show(expression)
        }
    }

    /// Runs on SceneKit's own thread, so it knows nothing of this object.
    nonisolated private static func action(_ move: HeadMove, side: Double, start: HeadMove.Pose) -> SCNAction {
        .customAction(duration: move.seconds) { node, time in
            // SceneKit's clock ends a little early now and then. He always ends at rest.
            let pose = move.pose(after: Double(time) >= move.seconds - 0.001 ? move.seconds : Double(time), side: side, start: start)
            node.eulerAngles = SCNVector3(pose.nod, pose.turn, -pose.tilt)
            node.position.y = Float(pose.lift)
            node.childNode(withName: "Antenna", recursively: true)?.eulerAngles.z = Float(-pose.antenna)
        }
    }

    /// Only sideways, so the page can still be scrolled over the head.
    func gestureRecognizerShouldBegin(_ recognizer: UIGestureRecognizer) -> Bool {
        guard let pull = recognizer as? UIPanGestureRecognizer else { return true }
        if bento != nil && (still || waiting) { return false }
        let way = pull.velocity(in: view)
        return abs(way.x) > abs(way.y)
    }
}
