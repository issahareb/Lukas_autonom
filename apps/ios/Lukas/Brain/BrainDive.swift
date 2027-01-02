// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SceneKit
import SwiftUI
import UIKit

/// The way into his head. It starts as exactly the picture of the small head on the page. Then the camera
/// flies through the glass of his face, whose black is the space the brain floats in.
@MainActor
final class BrainDive: UIView {
    var ready: () -> Void = {}
    var arrived: () -> Void = {}
    var left: () -> Void = {}
    let brain: BrainScene?
    /// Black without graphics: the brain is a list then.
    private let ground: UIView

    private let head: HeadPlayer?
    private let source: CGRect
    private let still: Bool
    /// 0: his face on the page. 1: inside.
    private var way = 0.0
    private var goal = 1.0
    private var link: CADisplayLink?
    private var last = 0.0
    private var isPlaced = false
    /// The front of the glass, in units of the model.
    private var glass: Float = 20
    private static let start: Float = 236, startHeight: Float = 3

    init(_ entry: BrainModel.Entry, model: HeadModel?, kit: BrainKit?, still: Bool) {
        source = entry.head
        self.still = still
        brain = kit.map { BrainScene($0, still: still) }
        var isDrawn: () -> Void = {}
        head = still ? nil : model.map { HeadPlayer($0) { isDrawn() } }
        ground = brain ?? UIView()
        super.init(frame: .zero)
        ground.backgroundColor = UIColor(hex: 0x0A0B09)
        ground.isHidden = true
        addSubview(ground)
        if let head {
            head.view.isUserInteractionEnabled = false
            head.update(entry.expression, thinks: false, plays: false, still: true, animated: false)
            addSubview(head.view)
            if let visor = head.view.scene?.rootNode.childNode(withName: "Visor", recursively: true) {
                let edge = visor.boundingBox.max
                glass = visor.convertPosition(edge, to: nil).z
            }
            isDrawn = { [weak self] in self?.begin() }
        }
    }
    @available(*, unavailable) required init?(coder: NSCoder) { fatalError("not from a file") }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard bounds.width > 0 else { return }
        ground.frame = bounds
        guard !isPlaced else { return }
        isPlaced = true
        if let view = head?.view {
            // Large enough to fill the screen from both places its middle will have.
            let middle = convert(CGPoint(x: source.midX, y: source.midY), from: nil)
            view.bounds = CGRect(x: 0, y: 0, width: 2 * max(middle.x, bounds.width - middle.x, bounds.midX), height: 2 * max(middle.y, bounds.height - middle.y, bounds.midY))
            view.center = middle
            head?.camera.camera?.zNear = 0.5
            // The same size on the screen as the small head with its angle of 20 degrees.
            let larger: CGFloat = view.bounds.height / max(source.height, 1), half: CGFloat = atan(tan(CGFloat.pi / 18) * larger)
            head?.camera.camera?.fieldOfView = half * 360 / CGFloat.pi
            // Never wait forever for a first picture.
            Task { [weak self] in try? await Task.sleep(for: .seconds(1)); self?.begin() }
        } else { begin() }
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { link?.invalidate(); link = nil; head?.stop() }
    }

    private var hasBegun = false
    private func begin() {
        guard !hasBegun, window != nil else { return }
        hasBegun = true
        ready()
        run()
    }

    func leave() {
        guard goal == 1 else { return }
        goal = 0
        run()
    }

    private func run() {
        guard link == nil else { return }
        last = CACurrentMediaTime()
        let link = CADisplayLink(target: self, selector: #selector(step))
        link.add(to: .main, forMode: .common)
        self.link = link
        show()
    }

    @objc private func step() {
        let now = CACurrentMediaTime(), seconds = min(now - last, 0.05)
        last = now
        let whole = still || head == nil ? 0.45 : goal > way ? 2.3 : 1.7
        way = goal > way ? min(goal, way + seconds / whole) : max(goal, way - seconds / whole)
        show()
        guard way == goal else { return }
        link?.invalidate()
        link = nil
        if way == 1 { head?.view.isHidden = true; arrived() } else { left() }
    }

    private func show() {
        guard let head else {
            ground.isHidden = false
            brain?.arrival = 1
            alpha = way
            return
        }
        let dive = Self.smooth(way / 0.62), share = Float(dive)
        // The distance shrinks by the same factor in the same time. That is what makes flying look even.
        let first = Self.start - glass
        SCNTransaction.begin()
        SCNTransaction.disableActions = true
        let height: Float = Self.startHeight - (1 + Self.startHeight) * share, away: Float = glass + first * pow(2.6 / first, share)
        head.camera.position = SCNVector3(x: 0, y: height, z: away)
        SCNTransaction.commit()
        let from = convert(CGPoint(x: source.midX, y: source.midY), from: nil), slide = Self.smooth(way / 0.45)
        head.view.center = CGPoint(x: from.x + (bounds.midX - from.x) * slide, y: from.y + (bounds.midY - from.y) * slide)
        // By now only black glass is to be seen, so nobody notices the change.
        let fade = Self.smooth((way - 0.5) / 0.14)
        head.view.isHidden = fade == 1
        head.view.alpha = 1 - fade
        ground.isHidden = way < 0.48
        let rest = max(0, min(1, (way - 0.46) / 0.54))
        brain?.arrival = Float(1 - pow(1 - rest, 3))
    }

    private static func smooth(_ x: Double) -> Double { let x = max(0, min(1, x)); return x * x * x * (x * (6 * x - 15) + 10) }
}

struct BrainCanvas: UIViewRepresentable {
    let entry: BrainModel.Entry
    let model: HeadModel?
    let kit: BrainKit?
    let space: BrainSpace?
    @Binding var chosen: Int?
    let area: Brain.Area?
    let covered: CGFloat
    let reading: Bool
    let obscured: Bool
    let isLeaving: Bool
    let ready: () -> Void
    let arrived: () -> Void
    let left: () -> Void
    let zoomed: (Bool) -> Void
    @Environment(\.accessibilityReduceMotion) private var still

    func makeUIView(context: Context) -> BrainDive {
        let view = BrainDive(entry, model: model, kit: kit, still: still)
        view.ready = ready
        view.arrived = arrived
        view.left = left
        view.brain?.chose = { chosen = $0 }
        view.brain?.zoomed = zoomed
        return view
    }

    func updateUIView(_ view: BrainDive, context: Context) {
        if let space { view.brain?.show(space) }
        view.brain?.reading = reading
        if let brain = view.brain, brain.rests != obscured { brain.rests = obscured }
        view.brain?.covered = covered
        view.brain?.highlight(area)
        view.brain?.select(chosen)
        if isLeaving { view.leave() }
    }
}

/// The brain on the page of Lukas.
struct SmallBrain: UIViewRepresentable {
    let kit: BrainKit
    let space: BrainSpace?
    let rests: Bool
    @Environment(\.accessibilityReduceMotion) private var still
    func makeUIView(context: Context) -> BrainScene { BrainScene(kit, still: still, isSmall: true) }
    func updateUIView(_ view: BrainScene, context: Context) {
        if let space { view.show(space) }
        view.rests = rests
    }
}
