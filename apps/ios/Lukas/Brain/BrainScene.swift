// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import MetalKit
import simd
import UIKit

/// Where the camera is: around a point, at a distance.
struct BrainPose {
    var center = SIMD3<Float>.zero
    var turn: Float = 0
    var rise: Float = 0
    var far: Float = 4

    var eye: SIMD3<Float> { center + far * SIMD3(sin(turn) * cos(rise), sin(rise), cos(turn) * cos(rise)) }

    /// Distances change by the same factor in the same time, so coming closer looks even.
    func moved(to other: BrainPose, _ share: Float) -> BrainPose {
        BrainPose(center: center + (other.center - center) * share, turn: turn + (other.turn - turn) * share,
                  rise: rise + (other.rise - rise) * share, far: far * pow(other.far / far, share))
    }
}

/// What every picture of the brain needs, made once and away from the screen.
final class BrainKit: @unchecked Sendable {
    /// nil: this device has no graphics for it. The brain is a list then.
    static let shared = Task.detached(priority: .userInitiated) { BrainKit() }
    static let dustCount = 900

    let device: any MTLDevice
    let queue: any MTLCommandQueue
    let pipelines: [String: any MTLRenderPipelineState]
    let outline: any MTLBuffer
    let outlineCount: Int
    let dust: any MTLBuffer

    private init?() {
        guard let device = MTLCreateSystemDefaultDevice(), let queue = device.makeCommandQueue(), let pipelines = Self.pipelines(device) else { return nil }
        // In no order, so that a part of them is a thinner brain and not half of one.
        let shell = BrainSpace.shell(36_000).map { SIMD4($0.place, $0.light) }
        var chance = Chance("dust")
        let specks = (0..<Self.dustCount).map { _ in SIMD4(4 * chance.next() - 2, 4 * chance.next() - 2, 4 * chance.next() - 2, chance.next()) }
        guard let outline = Self.buffer(device, shell), let dust = Self.buffer(device, specks) else { return nil }
        (self.device, self.queue, self.pipelines, self.outline, self.dust, outlineCount) = (device, queue, pipelines, outline, dust, shell.count)
    }

    func buffer(_ rows: [SIMD4<Float>]) -> (any MTLBuffer)? { Self.buffer(device, rows) }

    private static func buffer(_ device: any MTLDevice, _ rows: [SIMD4<Float>]) -> (any MTLBuffer)? {
        rows.isEmpty ? nil : device.makeBuffer(bytes: rows, length: rows.count * MemoryLayout<SIMD4<Float>>.stride, options: .storageModeShared)
    }

    private static func pipelines(_ device: any MTLDevice) -> [String: any MTLRenderPipelineState]? {
        do {
            let library = try device.makeLibrary(source: brainShaders, options: nil)
            var made: [String: any MTLRenderPipelineState] = [:]
            for (name, light) in [("outline", "spot"), ("dust", "spot"), ("link", "thread_light"), ("arm", "thread_light"), ("cell", "cell_light")] {
                let plan = MTLRenderPipelineDescriptor()
                plan.vertexFunction = library.makeFunction(name: name)
                plan.fragmentFunction = library.makeFunction(name: light)
                plan.rasterSampleCount = 4
                let color = plan.colorAttachments[0]!
                color.pixelFormat = .bgra8Unorm
                color.isBlendingEnabled = true
                color.sourceRGBBlendFactor = .one
                color.destinationRGBBlendFactor = .one
                color.sourceAlphaBlendFactor = .zero
                color.destinationAlphaBlendFactor = .one
                made[name] = try device.makeRenderPipelineState(descriptor: plan)
            }
            return made
        } catch {
            // The walk through the app looks for this line.
            print("error: brain: \(error)")
            return nil
        }
    }
}

/// Draws the brain and lets fingers turn it, come closer and choose a cell.
@MainActor
final class BrainScene: UIView, MTKViewDelegate, UIGestureRecognizerDelegate {
    /// 0: far in front of the face, dark. 1: arrived. The stage moves it.
    var arrival: Float = 0
    var chose: (Int?) -> Void = { _ in }
    /// How much of the lower end lies behind a card. The chosen cell moves up by half of it.
    var covered: CGFloat = 0
    var rests: Bool { get { canvas.isPaused } set { canvas.isPaused = newValue } }
    private var lift: Float = 0
    /// The small one on the page of Lukas: it only turns.
    private let isSmall: Bool

    private let canvas: MTKView
    private let kit: BrainKit
    private var cells: (any MTLBuffer)?, links: (any MTLBuffer)?, arms: (any MTLBuffer)?
    private var armOwners: [Int] = []

    private var space: BrainSpace?
    private var activity: BrainActivity?
    /// How visible every cell is now, and how visible it should become.
    private var shown: [Float] = [], wanted: [Float] = []
    private var selection: Int?
    private var area: Brain.Area?

    private var pose = BrainPose(), goal = BrainPose()
    private var pace: Float = 3
    private var spin = CGPoint.zero
    private var lastTouch = 0.0
    private var time: Float = 0, lastDraw = 0.0
    private let still: Bool
    private var world = simd_float4x4(1)

    private let names = UIView()
    private var labels: [Int: UILabel] = [:]
    private var candidates: [Int] = []

    init(_ kit: BrainKit, still: Bool, isSmall: Bool = false) {
        self.kit = kit
        self.still = still
        self.isSmall = isSmall
        canvas = MTKView(frame: .zero, device: kit.device)
        super.init(frame: .zero)

        canvas.colorPixelFormat = .bgra8Unorm
        canvas.sampleCount = 4
        canvas.clearColor = MTLClearColor(red: 10 / 255, green: 11 / 255, blue: 9 / 255, alpha: 1)
        canvas.delegate = self
        #if targetEnvironment(simulator)
        canvas.preferredFramesPerSecond = 10
        #else
        canvas.preferredFramesPerSecond = isSmall ? 30 : 60
        #endif
        for view in [canvas, names] {
            view.autoresizingMask = [.flexibleWidth, .flexibleHeight]
            addSubview(view)
        }
        names.isUserInteractionEnabled = false
        if isSmall { isUserInteractionEnabled = false; arrival = 1; return }
        let pull = UIPanGestureRecognizer(target: self, action: #selector(pulled)), pinch = UIPinchGestureRecognizer(target: self, action: #selector(pinched))
        pull.delegate = self
        pinch.delegate = self
        for gesture in [pull, pinch, UITapGestureRecognizer(target: self, action: #selector(tapped))] { addGestureRecognizer(gesture) }
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError("not from a file") }

    // MARK: Content

    static func color(_ node: Brain.Node) -> SIMD3<Float> { rgb(node.isSelf ? selfHex : hex(node.area)) }
    /// The colours of the areas in the dashboard, a little stronger.
    /// He himself is warm, like his shell. Everything he knows is lit around him.
    nonisolated static let selfHex: UInt32 = 0xFFE9C2
    nonisolated static func hex(_ area: Brain.Area) -> UInt32 { [0x78BAFF, 0x9F99FF, 0x65D8CE, 0xF0C878, 0xA6E08C, 0xE59AD8][area.rawValue] }
    private static func rgb(_ hex: UInt32) -> SIMD3<Float> { SIMD3(Float(hex >> 16 & 0xFF), Float(hex >> 8 & 0xFF), Float(hex & 0xFF)) / 255 }

    func show(_ space: BrainSpace) {
        guard self.space == nil else { return }
        var chance = Chance("phases"), cells: [SIMD4<Float>] = [], links: [SIMD4<Float>] = [], arms: [SIMD4<Float>] = []
        for (number, node) in space.nodes.enumerated() {
            let size: Float = node.isSelf ? 0.05 : node.isHub ? 0.02 + 0.0045 * min(5, log2(Float(space.linksOf[number].count + 1))) : 0.011 + 0.009 * Float(node.weight)
            cells += [SIMD4(space.places[number], size), SIMD4(Self.color(node), 0), SIMD4(-99, chance.next(), 0, 0)]
        }
        for (number, link) in space.links.enumerated() {
            let bend = space.bend(of: number)
            links += [SIMD4(space.places[link.from], 0.25 + 0.75 * link.weight), SIMD4(space.places[link.to], chance.next()), SIMD4(bend.0, -99), SIMD4(bend.1, 1),
                      SIMD4(Self.color(space.nodes[link.from]), 0), SIMD4(Self.color(space.nodes[link.to]), 0)]
        }
        for arm in space.arms() {
            arms += [SIMD4(space.places[arm.node], arm.phase), SIMD4(arm.way, 0), SIMD4(arm.bend, 0), SIMD4(Self.color(space.nodes[arm.node]), 0)]
            armOwners.append(arm.node)
        }
        self.cells = kit.buffer(cells)
        self.links = kit.buffer(links)
        self.arms = kit.buffer(arms)
        activity = BrainActivity(space)
        // They light up one after another, from the middle outwards.
        shown = space.places.map { -1.4 * ($0 * $0).sum().squareRoot() }
        self.space = space
        rethink()
    }

    /// Flies to a cell. nil: back to the whole brain.
    func select(_ node: Int?) {
        guard node != selection, let space else { return }
        selection = node
        pace = 2.6
        lastTouch = CACurrentMediaTime()
        if let node {
            let place = space.places[node], flat = hypot(place.x, place.z)
            goal.center = place
            if flat > 0.05 { goal.turn = Self.near(atan2(place.x, place.z), to: goal.turn) }
            goal.rise = max(-0.5, min(0.6, atan2(place.y, max(flat, 0.2)) * 0.6))
            goal.far = space.nodes[node].isSelf ? 1.25 : 0.85
            activity?.fire(node, at: time, in: space)
        } else {
            goal.center = .zero
            goal.far = overview
            goal.rise = 0.22
        }
        rethink()
    }

    func highlight(_ area: Brain.Area?) {
        guard area != self.area else { return }
        self.area = area
        rethink()
    }

    /// Which cells are bright, and which carry their names.
    private func rethink() {
        guard let space else { return }
        let near = selection.map { Set(space.neighbours(of: $0)) } ?? []
        wanted = space.nodes.indices.map { node in
            if let selection { return node == selection || near.contains(node) ? 1 : 0.16 }
            if let area { return space.nodes[node].area == area && !space.nodes[node].isSelf ? 1 : 0.12 }
            return space.nodes[node].isHub || space.nodes[node].isSelf ? 1 : 0.85
        }
        if let selection { candidates = Array(space.neighbours(of: selection).prefix(24)) }
        else {
            candidates = space.nodes.indices.filter { area == nil ? space.nodes[$0].isHub || space.nodes[$0].kind == "ziel" : space.nodes[$0].area == area }
                .sorted { space.linksOf[$0].count > space.linksOf[$1].count }.prefix(30).map { $0 }
        }
        updateLinks()
    }

    private func updateLinks() {
        guard let space, let rows = links?.contents().assumingMemoryBound(to: SIMD4<Float>.self) else { return }
        for number in space.links.indices {
            let link = space.links[number], isTraced = selection == link.from || selection == link.to
            rows[number * 6 + 5].w = isTraced ? 1 : 0
            // Signals leave the chosen cell.
            if isTraced { rows[number * 6 + 3].w = selection == link.from ? 1 : -1 }
        }
    }

    private static func near(_ angle: Float, to other: Float) -> Float { angle + ((other - angle) / (2 * .pi)).rounded() * 2 * .pi }

    // MARK: Camera

    private static let field: Float = 0.8
    /// The whole brain fits, also on a narrow screen.
    private var overview: Float {
        let tangent = tan(Self.field / 2), aspect = Float(bounds.width / max(bounds.height, 1))
        return min(7, max(1.02 / (tangent * max(aspect, 0.2)), 0.95 / tangent))
    }
    private static let entry = BrainPose(center: .zero, turn: 0, rise: 0, far: 11)

    override func layoutSubviews() {
        super.layoutSubviews()
        if selection == nil && lastTouch == 0 { goal = BrainPose(center: .zero, turn: 0.72, rise: 0.22, far: overview); pose = goal }
    }

    private func move(_ seconds: Float) {
        let now = CACurrentMediaTime()
        goal.turn += Float(spin.x) * seconds
        goal.rise = max(-1.2, min(1.2, goal.rise + Float(spin.y) * seconds))
        let slower = CGFloat(exp(-3.2 * seconds))
        spin = CGPoint(x: spin.x * slower, y: spin.y * slower)
        if !still, selection == nil, now - lastTouch > 3 { goal.turn += 0.07 * seconds }
        pose = still ? goal : pose.moved(to: goal, 1 - exp(-pace * seconds))
    }

    // MARK: Drawing

    func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

    func draw(in view: MTKView) {
        // Scrolled away.
        if isSmall, let window, !window.bounds.intersects(convert(bounds, to: window)) { return }
        let now = CACurrentMediaTime(), seconds = Float(min(max(now - lastDraw, 0), 0.1))
        lastDraw = now
        // With reduced motion the brain is a picture: lit, but nothing travels.
        time = still ? 4 : time + seconds
        move(seconds)
        glow(seconds)
        guard let commands = kit.queue.makeCommandBuffer(), let pass = view.currentRenderPassDescriptor, let target = view.currentDrawable,
              let pen = commands.makeRenderCommandEncoder(descriptor: pass) else { return }

        let size = SIMD2(Float(view.drawableSize.width), Float(view.drawableSize.height))
        let here = Self.entry.moved(to: pose, arrival), focal = 1 / tan(Self.field / 2)
        lift += (Float(covered / max(bounds.height, 1)) - lift) * (still ? 1 : 1 - exp(-3 * seconds))
        world = Self.projection(focal, aspect: size.x / max(size.y, 1), lift: lift * arrival) * Self.look(from: here.eye, to: here.center)
        let light = min(1, arrival * 3)
        var frame = Frame(world: world, eye: SIMD4(here.eye, light), view: SIMD4(size.x, size.y, size.y * focal / 2, time), tone: SIMD4(selection == nil ? 1 : 0.55, 0, 0, 0))
        pen.setVertexBytes(&frame, length: MemoryLayout<Frame>.stride, index: 1)
        func draw(_ name: String, _ data: (any MTLBuffer)?, _ kind: MTLPrimitiveType, _ corners: Int, _ copies: Int = 1) {
            guard let data, let pipeline = kit.pipelines[name], copies > 0 else { return }
            pen.setRenderPipelineState(pipeline)
            pen.setVertexBuffer(data, offset: 0, index: 0)
            pen.drawPrimitives(type: kind, vertexStart: 0, vertexCount: corners, instanceCount: copies)
        }
        draw("dust", kit.dust, .point, BrainKit.dustCount)
        draw("outline", kit.outline, .point, isSmall ? kit.outlineCount * 2 / 5 : kit.outlineCount)
        draw("link", links, .triangleStrip, 50, space?.links.count ?? 0)
        draw("arm", arms, .triangleStrip, 22, armOwners.count)
        draw("cell", cells, .triangleStrip, 4, space?.nodes.count ?? 0)
        pen.endEncoding()
        commands.present(target)
        commands.commit()
        if !isSmall { placeNames(seconds) }
    }

    private struct Frame { var world: simd_float4x4, eye: SIMD4<Float>, view: SIMD4<Float>, tone: SIMD4<Float> }

    /// Thoughts and the fading between bright and dim.
    private func glow(_ seconds: Float) {
        guard let space, arrival > 0.45 else { return }
        if !still { activity?.advance(to: time, in: space) }
        let share = still ? 1 : 1 - exp(-4 * seconds)
        for node in shown.indices { shown[node] += shown[node] < 0 ? min(seconds * 1.6, -shown[node] + 0.01) : (wanted[node] - shown[node]) * share }
        let float4 = SIMD4<Float>.self
        if let rows = cells?.contents().assumingMemoryBound(to: float4) {
            for node in shown.indices {
                rows[node * 3 + 1].w = max(0, shown[node])
                rows[node * 3 + 2].x = activity?.lit[node] ?? -99
                rows[node * 3 + 2].z += ((node == selection ? 1 : 0) - rows[node * 3 + 2].z) * share
            }
        }
        if let rows = links?.contents().assumingMemoryBound(to: float4) {
            for (number, link) in space.links.enumerated() {
                // As bright as the dimmer end. On a chosen cell both are bright.
                let light = max(0, min(shown[link.from], shown[link.to]))
                rows[number * 6 + 4].w = selection == nil || rows[number * 6 + 5].w > 0 ? light : light * 0.5
                rows[number * 6 + 2].w = activity?.started[number] ?? -99
                if rows[number * 6 + 5].w == 0 { rows[number * 6 + 3].w = activity?.forward[number] == false ? -1 : 1 }
            }
        }
        if let rows = arms?.contents().assumingMemoryBound(to: float4) { for (number, node) in armOwners.enumerated() { rows[number * 4 + 3].w = max(0, shown[node]) } }
    }

    private static func projection(_ focal: Float, aspect: Float, lift: Float) -> simd_float4x4 {
        let near: Float = 0.02, far: Float = 30
        return simd_float4x4(SIMD4(focal / aspect, 0, 0, 0), SIMD4(0, focal, 0, 0), SIMD4(0, -lift, far / (near - far), -1), SIMD4(0, 0, near * far / (near - far), 0))
    }
    private static func look(from eye: SIMD3<Float>, to center: SIMD3<Float>) -> simd_float4x4 {
        let z = simd_normalize(eye - center), x = simd_normalize(simd_cross(SIMD3(0, 1, 0), z)), y = simd_cross(z, x)
        return simd_float4x4(SIMD4(x.x, y.x, z.x, 0), SIMD4(x.y, y.y, z.y, 0), SIMD4(x.z, y.z, z.z, 0), SIMD4(-simd_dot(x, eye), -simd_dot(y, eye), -simd_dot(z, eye), 1))
    }

    /// Place on the screen and distance. nil: behind the camera.
    private func project(_ place: SIMD3<Float>) -> (point: CGPoint, far: Float)? {
        let at = world * SIMD4(place, 1)
        guard at.w > 0.05 else { return nil }
        return (CGPoint(x: CGFloat(at.x / at.w + 1) / 2 * bounds.width, y: CGFloat(1 - at.y / at.w) / 2 * bounds.height), at.w)
    }

    // MARK: Names

    private func placeNames(_ seconds: Float) {
        guard let space else { return }
        let share = CGFloat(1 - exp(-6 * seconds)), page = bounds.insetBy(dx: 8, dy: 0).inset(by: UIEdgeInsets(top: safeAreaInsets.top + 60, left: 0, bottom: safeAreaInsets.bottom + max(90, covered), right: 0))
        var taken: [CGRect] = [], placed: Set<Int> = []
        // Those already visible go first, otherwise names would flicker while the brain turns.
        let order: [Int] = arrival < 0.98 ? [] : candidates.filter { (labels[$0]?.alpha ?? 0) > 0.3 } + candidates.filter { (labels[$0]?.alpha ?? 0) <= 0.3 }
        for node in order {
            guard placed.count < 8, let spot = project(space.places[node]) else { continue }
            let label = labels[node] ?? makeLabel(node, space.nodes[node].title)
            let size = label.bounds.size, box = CGRect(x: spot.point.x - size.width / 2, y: spot.point.y + 9, width: size.width, height: size.height)
            guard page.contains(box), !taken.contains(where: { $0.insetBy(dx: -8, dy: -7).intersects(box) }) else { continue }
            taken.append(box)
            placed.insert(node)
            label.tag = Int(min(100, max(35, 130 - spot.far * 18)))
        }
        for (node, label) in labels {
            if let spot = project(space.places[node]) { label.center = CGPoint(x: spot.point.x, y: spot.point.y + 9 + label.bounds.height / 2) } else { label.alpha = 0 }
            label.alpha += ((placed.contains(node) ? CGFloat(label.tag) / 100 : 0) - label.alpha) * share
        }
    }

    private func makeLabel(_ node: Int, _ title: String) -> UILabel {
        let label = UILabel()
        label.text = title
        label.font = .systemFont(ofSize: 12, weight: .semibold)
        label.textColor = UIColor(hex: 0xECEBE3)
        label.alpha = 0
        label.layer.shadowColor = UIColor.black.cgColor
        label.layer.shadowOpacity = 0.9
        label.layer.shadowRadius = 3
        label.layer.shadowOffset = .zero
        label.sizeToFit()
        label.bounds.size.width = min(label.bounds.width, 150)
        // What is chosen is read out by the card and the list.
        label.isAccessibilityElement = false
        names.addSubview(label)
        labels[node] = label
        return label
    }

    // MARK: Fingers

    @objc private func pulled(_ pull: UIPanGestureRecognizer) {
        guard arrival > 0.98 else { return }
        lastTouch = CACurrentMediaTime()
        pace = 14
        let way = pull.translation(in: self)
        pull.setTranslation(.zero, in: self)
        goal.turn -= Float(way.x) * 0.0075
        goal.rise = max(-1.2, min(1.2, goal.rise + Float(way.y) * 0.006))
        if pull.state == .began { spin = .zero }
        if pull.state == .ended, !still { let speed = pull.velocity(in: self); spin = CGPoint(x: -speed.x * 0.006, y: speed.y * 0.0035) }
    }

    @objc private func pinched(_ pinch: UIPinchGestureRecognizer) {
        guard arrival > 0.98 else { return }
        lastTouch = CACurrentMediaTime()
        pace = 14
        goal.far = max(0.35, min(overview * 1.3, goal.far / Float(pinch.scale)))
        pinch.scale = 1
    }

    @objc private func tapped(_ tap: UITapGestureRecognizer) {
        guard arrival > 0.98, let space else { return }
        let finger = tap.location(in: self)
        let hits = space.places.indices.compactMap { node -> (node: Int, miss: CGFloat)? in
            guard let spot = project(space.places[node]) else { return nil }
            let miss = hypot(spot.point.x - finger.x, spot.point.y - finger.y)
            // Large cells are easier to hit, and the nearer one wins.
            return miss < (space.nodes[node].isHub || space.nodes[node].isSelf ? 34 : 26) ? (node, miss + CGFloat(spot.far) * 4) : nil
        }
        let hit = hits.min { $0.miss < $1.miss }?.node
        chose(hit == selection ? nil : hit)
    }

    func gestureRecognizer(_ one: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
}
