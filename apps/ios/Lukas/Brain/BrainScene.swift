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
                let color = plan.colorAttachments[0]!
                color.pixelFormat = .bgra8Unorm
                color.isBlendingEnabled = true
                color.sourceRGBBlendFactor = .one
                // From far away every light adds to the others. From close by it only fills what is still dark: many of them
                // over each other come close to white and stop there. The shaders say how much of that applies.
                color.destinationRGBBlendFactor = .oneMinusSourceAlpha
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
    /// Fingers came closer (true), or the whole brain is in the picture again (false).
    var zoomed: (Bool) -> Void = { _ in }
    private var isClose = false
    /// How much of the lower end lies behind a card. The chosen cell moves up by half of it.
    var covered: CGFloat = 0
    var reading = false {
        didSet {
            #if !targetEnvironment(simulator)
            if reading != oldValue { canvas.preferredFramesPerSecond = reading ? 15 : 30 }
            #endif
        }
    }
    var rests: Bool { get { canvas.isPaused } set { canvas.isPaused = newValue } }
    private var lift: Float = 0
    /// The small one on the page of Lukas: it only turns.
    private let isSmall: Bool

    private let canvas: MTKView
    private let kit: BrainKit
    private var cells: (any MTLBuffer)?, links: (any MTLBuffer)?, arms: (any MTLBuffer)?
    private var drawing: BrainDrawing?
    /// What of it is in the picture, and where the numbers of that stand for the graphics chip: one place per picture on its way.
    private var sight: BrainSight?
    private var seen: [any MTLBuffer] = [], turnOfSeen = 0
    private var exposure: Float = 1
    private var pictures = PictureLoad()
    /// The cell the camera comes closer to, and how many steps it is already deeper than numbers can say.
    private var target: Int?
    private var depth = BrainDepth()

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
    /// Places are seen from the middle of the picture, so that tiny distances there stay exact.
    private var world = simd_float4x4(1), origin = SIMD3<Float>.zero, nearness: Float = 1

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
        // Every edge is calculated for its pixel already. Smoothing them once more only cost time.
        canvas.autoResizeDrawable = false
        canvas.framebufferOnly = true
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
        let drawing = BrainDrawing(space, color: Self.color)
        cells = kit.buffer(drawing.cells)
        links = kit.buffer(drawing.links)
        arms = kit.buffer(drawing.arms)
        self.drawing = drawing
        sight = BrainSight(space, drawing)
        let room = 4 * (space.nodes.count + space.links.count * 2 + drawing.armOwners.count) + 4 * 256
        seen = (0..<4).compactMap { _ in kit.device.makeBuffer(length: room, options: .storageModeShared) }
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
        surface()
        pace = 2.6
        lastTouch = CACurrentMediaTime()
        if let node {
            target = node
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
            isClose = false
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
            rows[number * BrainDrawing.linkRows + 5].w = isTraced ? 1 : 0
            // Signals leave the chosen cell.
            if isTraced { rows[number * BrainDrawing.linkRows + 3].w = selection == link.from ? 1 : -1 }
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
        sharpen()
        if selection == nil && lastTouch == 0 { goal = BrainPose(center: .zero, turn: 0.72, rise: 0.22, far: overview); pose = goal }
    }

    /// As sharp as the screen, or a little less while the phone would otherwise not keep up.
    private func sharpen() {
        let scale = max(1, window?.screen.nativeScale ?? traitCollection.displayScale) * pictures.share
        let size = CGSize(width: (bounds.width * scale).rounded(), height: (bounds.height * scale).rounded())
        if size.width > 0, size.height > 0, size != canvas.drawableSize { canvas.drawableSize = size }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        sharpen()
    }

    /// How long the graphics chip took for a picture.
    private func weigh(_ seconds: Double) {
        #if !targetEnvironment(simulator)
        guard !isSmall, !reading else { return }
        // While nobody touches it, half as many pictures are enough for the slow turning, and there is time for sharp ones.
        let now = CACurrentMediaTime(), isCalm = now - lastTouch > 1.5 && arrival > 0.98 && selection == nil
        let wish = isCalm ? 30 : 60
        if canvas.preferredFramesPerSecond != wish { canvas.preferredFramesPerSecond = wish }
        if pictures.add(seconds, at: now, budget: isCalm ? 0.024 : 0.0115) { sharpen() }
        #endif
    }

    private func move(_ seconds: Float) {
        let now = CACurrentMediaTime()
        goal.turn += Float(spin.x) * seconds
        goal.rise = max(-1.2, min(1.2, goal.rise + Float(spin.y) * seconds))
        let slower = CGFloat(exp(-3.2 * seconds))
        spin = CGPoint(x: spin.x * slower, y: spin.y * slower)
        if !still, selection == nil, now - lastTouch > 3 { goal.turn += 0.07 * seconds }
        pose = still ? goal : pose.moved(to: goal, 1 - exp(-pace * seconds))
        // Deeper than numbers can say: the same picture from twice as far, and one step more to count.
        guard let target, let space, pose.center == space.places[target], goal.center == pose.center else { return }
        let ahead = goal.far / pose.far, before = depth
        pose.far = depth.settle(pose.far)
        if depth != before { goal.far = pose.far * ahead }
    }

    /// Back up from the depth of a cell, for flying somewhere else.
    private func surface() { depth = BrainDepth() }

    /// How large the cell the camera is at lies in the picture. 1: it fills it.
    private func fills(_ far: Float, focal: Float) -> Float {
        guard let target, let space, let drawing else { return 0 }
        let away = pose.center - space.places[target], size = drawing.sizes[target]
        guard (away * away).sum().squareRoot() < size else { return 0 }
        let share = min(1, max(0, (size / far * focal * Float(bounds.height / max(bounds.width, 1)) - 0.45) / 0.55))
        return share * share * (3 - 2 * share)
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
        world = Self.projection(focal, aspect: size.x / max(size.y, 1), lift: lift * arrival, near: 0.02 * min(1, here.far)) * Self.look(from: here.eye - here.center, to: .zero)
        origin = here.center
        nearness = min(1, here.far * 2)
        let light = min(1, arrival * 3), unit = size.y * focal / 2
        sight?.look(.init(world: (world.columns.0, world.columns.1, world.columns.2, world.columns.3), origin: here.center, width: size.x, height: size.y, unit: unit, far: here.far, overview: overview),
                    shown: shown, target: self.target)
        // Eyes need a moment too.
        exposure += ((sight?.exposure ?? 1) - exposure) * (still ? 1 : 1 - exp(-6 * seconds))
        var frame = Frame(world: world, eye: SIMD4(here.eye - here.center, light), view: SIMD4(size.x, size.y, unit, time),
                          tone: SIMD4(selection == nil ? 1 : 0.55, nearness, 0, fills(here.far, focal: focal)), origin: SIMD4(here.center, Float(depth.steps)), calm: SIMD4(exposure, BrainSight.glow(here.far, overview: overview), BrainSight.focus(here.far, overview: overview), 0))
        pen.setFragmentBytes(&frame, length: MemoryLayout<Frame>.stride, index: 1)
        pen.setVertexBytes(&frame, length: MemoryLayout<Frame>.stride, index: 1)
        func draw(_ name: String, _ data: (any MTLBuffer)?, _ kind: MTLPrimitiveType, _ corners: Int, _ copies: Int = 1) {
            guard let data, let pipeline = kit.pipelines[name], copies > 0 else { return }
            pen.setRenderPipelineState(pipeline)
            pen.setVertexBuffer(data, offset: 0, index: 0)
            pen.drawPrimitives(type: kind, vertexStart: 0, vertexCount: corners, instanceCount: copies)
        }
        draw("dust", kit.dust, .point, BrainKit.dustCount)
        draw("outline", kit.outline, .point, isSmall ? kit.outlineCount * 2 / 5 : kit.outlineCount)
        if let sight, !seen.isEmpty {
            turnOfSeen = (turnOfSeen + 1) % seen.count
            var used = 0
            /// Draws only what is in the picture. `pieces`: how many a curve is made of, 0 for cells.
            func drawSeen(_ name: String, _ data: (any MTLBuffer)?, _ these: [UInt32], pieces: Int) {
                let numbers = seen[turnOfSeen]
                guard !these.isEmpty, used + these.count * 4 <= numbers.length else { return }
                numbers.contents().advanced(by: used).copyMemory(from: these, byteCount: these.count * 4)
                pen.setVertexBuffer(numbers, offset: used, index: 2)
                var count = Float(pieces)
                pen.setVertexBytes(&count, length: MemoryLayout<Float>.stride, index: 3)
                draw(name, data, .triangleStrip, pieces == 0 ? 4 : 2 * pieces + 2, these.count)
                used = (used + these.count * 4 + 255) & ~255
            }
            drawSeen("link", links, sight.links, pieces: isSmall ? 12 : 24)
            drawSeen("link", links, sight.longLinks, pieces: isSmall ? 24 : here.far > 0.5 ? 48 : 144)
            drawSeen("arm", arms, sight.arms, pieces: isSmall ? 8 : 20)
            drawSeen("cell", cells, sight.cells, pieces: 0)
        }
        pen.endEncoding()
        commands.present(target)
        commands.addCompletedHandler { @Sendable [weak self] done in
            let spent = done.gpuEndTime - done.gpuStartTime
            Task { @MainActor in self?.weigh(spent) }
        }
        commands.commit()
        if !isSmall { placeNames(seconds) }
    }

    private struct Frame { var world: simd_float4x4, eye: SIMD4<Float>, view: SIMD4<Float>, tone: SIMD4<Float>, origin: SIMD4<Float>, calm: SIMD4<Float> }

    /// Thoughts and the fading between bright and dim.
    private func glow(_ seconds: Float) {
        guard let space, arrival > 0.45 else { return }
        if !still { activity?.advance(to: time, in: space) }
        let share = still ? 1 : 1 - exp(-4 * seconds)
        for node in shown.indices { shown[node] += shown[node] < 0 ? min(seconds * 1.6, -shown[node] + 0.01) : (wanted[node] - shown[node]) * share }
        let float4 = SIMD4<Float>.self
        if let rows = cells?.contents().assumingMemoryBound(to: float4) {
            for node in shown.indices {
                rows[node * BrainDrawing.cellRows + 1].w = max(0, shown[node])
                rows[node * BrainDrawing.cellRows + 2] = SIMD4(activity?.lit[node] ?? -99, rows[node * BrainDrawing.cellRows + 2].y,
                                                               rows[node * BrainDrawing.cellRows + 2].z + ((node == selection ? 1 : 0) - rows[node * BrainDrawing.cellRows + 2].z) * share, node == target ? 1 : 0)
            }
        }
        if let rows = links?.contents().assumingMemoryBound(to: float4) {
            for (number, link) in space.links.enumerated() {
                // As bright as the dimmer end. On a chosen cell both are bright.
                let light = max(0, min(shown[link.from], shown[link.to]))
                let row = number * BrainDrawing.linkRows
                rows[row + 4].w = selection == nil || rows[row + 5].w > 0 ? light : light * 0.5
                rows[row + 2].w = activity?.started[number] ?? -99
                if rows[row + 5].w == 0 { rows[row + 3].w = activity?.forward[number] == false ? -1 : 1 }
            }
        }
        if let rows = arms?.contents().assumingMemoryBound(to: float4) { for (number, node) in (drawing?.armOwners ?? []).enumerated() { rows[number * BrainDrawing.armRows + 3].w = max(0, shown[node]) } }
    }

    private static func projection(_ focal: Float, aspect: Float, lift: Float, near: Float) -> simd_float4x4 {
        let far: Float = 30
        return simd_float4x4(SIMD4(focal / aspect, 0, 0, 0), SIMD4(0, focal, 0, 0), SIMD4(0, -lift, far / (near - far), -1), SIMD4(0, 0, near * far / (near - far), 0))
    }
    private static func look(from eye: SIMD3<Float>, to center: SIMD3<Float>) -> simd_float4x4 {
        let z = simd_normalize(eye - center), x = simd_normalize(simd_cross(SIMD3(0, 1, 0), z)), y = simd_cross(z, x)
        return simd_float4x4(SIMD4(x.x, y.x, z.x, 0), SIMD4(x.y, y.y, z.y, 0), SIMD4(x.z, y.z, z.z, 0), SIMD4(-simd_dot(x, eye), -simd_dot(y, eye), -simd_dot(z, eye), 1))
    }

    /// Place on the screen and distance. nil: behind the camera.
    private func project(_ place: SIMD3<Float>) -> (point: CGPoint, far: Float)? {
        let at = world * SIMD4(place - origin, 1)
        guard at.w > 0.05 * nearness else { return nil }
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
        // Drawn once and then only moved.
        label.layer.shouldRasterize = true
        label.layer.rasterizationScale = traitCollection.displayScale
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
        let closer = max(0.2, Float(pinch.scale)), before = goal.far
        pinch.scale = 1
        if pinch.state == .began, selection == nil, before > 0.1 { target = cell(at: pinch.location(in: self), within: 90) ?? target }
        // There is no end to coming closer: `move` counts the steps.
        goal.far = min(overview * 1.3, before / closer)
        if !isClose, goal.far < overview * 0.88 { isClose = true; zoomed(true) }
        else if isClose, goal.far > overview * 0.97 { isClose = false; zoomed(false) }
        guard let space else { return }
        if closer > 1, selection == nil {
            // What lies between the fingers comes to the middle.
            let aim = target.map { space.places[$0] } ?? .zero, size = target.flatMap { drawing?.sizes[$0] } ?? 0.01
            goal.center = goal.far < size * 6 ? aim : goal.center + (aim - goal.center) * (1 - pow(closer, -2.4))
        } else if closer < 1, selection == nil {
            // And on the way out the whole brain does.
            goal.center *= 1 - (1 - closer * closer) * min(1, max(0, goal.far - 0.4))
        }
    }

    @objc private func tapped(_ tap: UITapGestureRecognizer) {
        guard arrival > 0.98 else { return }
        let hit = cell(at: tap.location(in: self), within: 26)
        chose(hit == selection ? nil : hit)
    }

    /// The cell under a finger. From close by it is as large as it looks.
    private func cell(at finger: CGPoint, within reach: CGFloat) -> Int? {
        guard let space, let drawing else { return nil }
        let unit = bounds.height / 2 / CGFloat(tan(Self.field / 2))
        return space.places.indices.compactMap { node -> (node: Int, miss: CGFloat)? in
            guard let spot = project(space.places[node]) else { return nil }
            let miss = hypot(spot.point.x - finger.x, spot.point.y - finger.y)
            // Large cells are easier to hit, and the nearer one wins.
            let large = CGFloat(drawing.sizes[node]) * unit / CGFloat(max(spot.far, 0.000001))
            return miss < max(large, space.nodes[node].isHub || space.nodes[node].isSelf ? reach + 8 : reach) ? (node, miss + CGFloat(spot.far) * 4) : nil
        }
        .min { $0.miss < $1.miss }?.node
    }

    func gestureRecognizer(_ one: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith other: UIGestureRecognizer) -> Bool { true }
}

/// Measures how long the pictures take, and says when they should have fewer or more pixels.
struct PictureLoad {
    /// Part of the full sharpness, in each direction.
    private(set) var share: CGFloat = 1
    private var load = 0.0, changed = 0.0

    /// true: `share` is another one now.
    mutating func add(_ seconds: Double, at now: Double, budget: Double) -> Bool {
        guard seconds > 0, seconds < 1 else { return false }
        load = load == 0 ? seconds : load * 0.8 + seconds * 0.2
        // One step has two thirds of the pixels. Half the budget must be free before the step back, or it would go to and fro.
        if load > budget, share > 0.52, now - changed > 0.25 { share *= 0.8 }
        else if load < budget * 0.5, share < 1, now - changed > 0.8 { share = min(1, share / 0.8) }
        else { return false }
        (load, changed) = (0, now)
        return true
    }
}
