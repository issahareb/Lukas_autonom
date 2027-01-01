// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

/// The browser somebody is about to steer.
struct Wheel: Identifiable {
    let browser: BrowserModel
    let handover: Handover?
    var id: ObjectIdentifier { ObjectIdentifier(browser) }
}

/// Lukas' browser inside the conversation: live while he works, with the wheel one tap away.
struct BrowserCard: View {
    let browser: BrowserModel
    let handover: Handover?
    let isLive: Bool
    let take: () -> Void

    private var title: String {
        if handover != nil { return t("Lukas needs you in the browser", "Lukas braucht dich im Browser") }
        return isLive ? t("Lukas is working in the browser", "Lukas arbeitet im Browser") : t("The browser is still open", "Der Browser ist noch offen")
    }

    var body: some View {
        let site = browser.view.map(\.site).flatMap { $0.isEmpty ? nil : $0 } ?? BrowserView.site(of: handover?.page ?? "")
        VStack(alignment: .leading, spacing: 15) {
            HStack(alignment: .top, spacing: 12) {
                RowSymbol(name: handover == nil ? "globe" : "hand.raised.fill")
                VStack(alignment: .leading, spacing: 3) {
                    Text(title).font(.headline).foregroundStyle(.ink)
                    if let handover { Text(handover.reason).font(.subheadline).foregroundStyle(.muted) }
                }
                .frame(minHeight: 40)
            }
            .accessibilityElement(children: .combine)
            Button(action: take) {
                VStack(spacing: 0) {
                    HStack(spacing: 7) {
                        Image(systemName: "globe").font(.caption2)
                        Text(site.isEmpty ? t("Opens when you take over", "Öffnet sich, wenn du übernimmst") : site).font(.footnote.weight(.medium)).lineLimit(1)
                        Spacer(minLength: 0)
                    }
                    .foregroundStyle(.muted).padding(.horizontal, 14).frame(height: 38)
                    if let picture = browser.view?.bild {
                        Color.clear.frame(height: 190).overlay(alignment: .top) { PagePicture(data: picture) }.clipped()
                    }
                }
                .background(Color.sunken).clipShape(.rect(cornerRadius: 16, style: .continuous))
                .overlay { RoundedRectangle(cornerRadius: 16, style: .continuous).strokeBorder(Color.line) }
                .contentShape(.rect)
            }
            .buttonStyle(.plain).accessibilityHidden(true)
            Group {
                if handover == nil { Button(t("Take the wheel", "Steuer übernehmen"), action: take).buttonStyle(.quietWide) }
                else { Button(t("Take the wheel", "Steuer übernehmen"), action: take).buttonStyle(.actionWide) }
            }
            .accessibilityIdentifier("take-wheel")
        }
        .padding(18).cardSurface()
        .accessibilityElement(children: .contain).accessibilityIdentifier("browser-card")
    }
}

/// Decoded once per picture, not with every key that is typed below it.
private struct PagePicture: View, Equatable {
    let data: Data
    var body: some View {
        if let picture = UIImage(data: data) { Image(uiImage: picture).resizable().scaledToFill() }
    }
}

/// The browser at full size. Fingers and keys go straight to the page, not to Lukas and not into the chat.
struct BrowserStage: View {
    let wheel: Wheel
    /// True when Lukas may go on with the task.
    let close: (Bool) -> Void
    @Environment(\.accessibilityReduceMotion) private var still
    @State private var space = CGSize.zero
    @State private var text = ""
    @State private var address: String?
    @State private var touch: Touch?
    @State private var lastDrag: CGSize?
    /// Where the finger was last, so the keyboard never covers that place.
    @State private var focusY = 0.0
    @State private var isClosing = false
    @FocusState private var focus: Focus?

    private enum Focus { case address, text }
    private struct Touch: Equatable { let place: CGPoint; let id = UUID() }
    private var browser: BrowserModel { wheel.browser }
    private var field: BrowserView.Field? { browser.view?.feld }

    var body: some View {
        VStack(spacing: 0) {
            bar
            hint
            page
            keys
        }
        .background(Color.paper)
        .interactiveDismissDisabled()
        .onChange(of: field) { before, now in
            guard before?.art != now?.art || before?.name != now?.name else { return }
            // The field below the page is only ready after this update.
            Task { @MainActor in
                if now == nil { if focus == .text { focus = nil } } else if now?.optionen == nil { focus = .text }
            }
        }
        .sensoryFeedback(.impact(weight: .light), trigger: touch)
    }

    // MARK: Above the page

    private var bar: some View {
        HStack(spacing: 8) {
            if browser.session.hasPrefix("cloud-") {
                Label(browser.view?.site ?? "", systemImage: "globe")
                    .lineLimit(1).font(.subheadline).frame(maxWidth: .infinity, alignment: .leading)
            } else {
                Button { browser.send(.back) } label: { Image(systemName: "chevron.left").frame(width: 44, height: 44) }.accessibilityLabel(t("Previous page", "Vorige Seite"))
                HStack(spacing: 7) {
                    Image(systemName: "globe").font(.caption2).foregroundStyle(.muted)
                    TextField(t("Web address", "Webadresse"), text: Binding { address ?? browser.view?.site ?? "" } set: { address = $0 })
                        .focused($focus, equals: .address).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.go)
                        .font(.subheadline.weight(.medium))
                        .onSubmit {
                            if let wanted = address?.trimmingCharacters(in: .whitespaces), !wanted.isEmpty { browser.send(.open(wanted)) }
                            address = nil
                        }
                        .onChange(of: focus) { _, now in address = now == .address ? browser.view?.url ?? "" : nil }
                    Button { browser.send(.reload) } label: { Image(systemName: "arrow.clockwise").font(.footnote.weight(.semibold)).frame(width: 34, height: 40) }
                        .foregroundStyle(.muted).accessibilityLabel(t("Reload page", "Seite neu laden"))
                }
                .padding(.leading, 13).padding(.trailing, 3).frame(height: 44).background(Color.sunken, in: .capsule)
            }
            Button { finish(true) } label: {
                if isClosing { ProgressView().tint(.onAction) } else { Text(t("Done", "Fertig")) }
            }
            .buttonStyle(CompactAction()).disabled(isClosing).accessibilityIdentifier("wheel-done")
        }
        .foregroundStyle(.ink).padding(.horizontal, 10).padding(.top, 6).padding(.bottom, 8)
    }

    private var hint: some View {
        HStack(spacing: 11) {
            Portrait(expression: .curious, size: 38)
            VStack(alignment: .leading, spacing: 1) {
                Text(wheel.handover?.reason ?? t("You have the wheel", "Du steuerst")).font(.footnote.weight(.semibold)).foregroundStyle(.ink).lineLimit(2)
                Text(t("Your server and the site receive your input. Check the address before entering any details.", "Dein Server und die Website erhalten Eingaben. Prüfe zuerst die Adresse.")).font(.caption).foregroundStyle(.muted)
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16).padding(.vertical, 9).background(Color.glowSoft)
        .accessibilityElement(children: .combine)
    }

    // MARK: The page

    private var page: some View {
        GeometryReader { room in
            let shown = pictureSize(room.size), moved = shift(shown.height, in: room.size.height)
            ZStack(alignment: .top) {
                if let picture = browser.view?.bild {
                    PagePicture(data: picture).equatable().frame(width: shown.width, height: shown.height).offset(y: -moved)
                        .accessibilityElement().accessibilityLabel(t("Browser page", "Seite im Browser")).accessibilityIdentifier("browser-page")
                        .animation(still ? nil : .smooth(duration: 0.25), value: moved)
                } else if browser.problem == nil {
                    VStack(spacing: 14) { ProgressView(); Text(t("Opening the browser …", "Der Browser öffnet sich …")).font(.subheadline).foregroundStyle(.muted) }
                        .frame(maxWidth: .infinity, maxHeight: .infinity)
                }
                if let touch { TouchMark().position(touch.place).id(touch.id) }
                if browser.isLost { pause }
                else if let problem = browser.problem { ProblemNote(text: explain(problem), action: retry(problem)).padding(14) }
            }
            .frame(width: room.size.width, height: room.size.height, alignment: .top)
            .clipped().contentShape(.rect)
            .gesture(steer(shown, moved: moved))
            .task {
                space = room.size
                await take()
                await browser.follow()
            }
        }
        .background(Color.sunken)
        // The keyboard makes this area smaller. The page keeps the shape it had when it was taken over.
        .overlay(alignment: .top) { Color.line.frame(height: 0.5) }
    }

    private func pictureSize(_ room: CGSize) -> CGSize {
        let width = browser.view?.breite ?? room.width, height = browser.view?.hoehe ?? room.height
        return CGSize(width: room.width, height: width > 0 ? room.width * height / width : room.height)
    }
    private func shift(_ height: CGFloat, in room: CGFloat) -> CGFloat {
        height > room + 4 ? min(height - room, max(0, focusY * height - room / 2)) : 0
    }

    private func steer(_ shown: CGSize, moved: CGFloat) -> some Gesture {
        func share(_ place: CGPoint) -> (x: Double, y: Double) { (place.x / max(1, shown.width), (place.y + moved) / max(1, shown.height)) }
        return DragGesture(minimumDistance: 0)
            .onChanged { drag in
                guard browser.view?.bild != nil, !browser.isLost else { return }
                if lastDrag == nil, hypot(drag.translation.width, drag.translation.height) < 9 { return }
                let before = lastDrag ?? .zero, at = share(drag.location)
                browser.send(.scroll(x: at.x, y: at.y, dx: 0, dy: (before.height - drag.translation.height) * 1.4))
                lastDrag = drag.translation
            }
            .onEnded { drag in
                defer { lastDrag = nil }
                guard lastDrag == nil, browser.view?.bild != nil, !browser.isLost else { return }
                let at = share(drag.location)
                focusY = at.y
                touch = Touch(place: drag.location)
                // What stands below belongs to the field that was open until now.
                insert()
                browser.send(.tap(x: at.x, y: at.y))
            }
    }

    private var pause: some View {
        VStack(spacing: 16) {
            Text(t("Nothing happened for a while, so Lukas may continue.", "Eine Weile ist nichts passiert, darum darf Lukas weitermachen.")).multilineTextAlignment(.center)
            Button(t("Take over again", "Wieder übernehmen")) { Task { await take() } }.buttonStyle(.action)
        }
        .padding(28).frame(maxWidth: .infinity, maxHeight: .infinity).background(.ultraThinMaterial)
    }

    // MARK: Below the page

    private var keys: some View {
        HStack(spacing: 6) {
            if let field, let options = field.optionen { choice(field, options) } else { entry }
            key("delete.left", t("Delete a character", "Zeichen löschen")) { browser.send(.key("Backspace")) }
            key("arrow.right.to.line", t("Next field", "Nächstes Feld")) { insert(then: "Tab") }
            key("return", t("Enter", "Eingabetaste")) { insert(then: "Enter") }
        }
        .padding(.horizontal, 10).padding(.vertical, 8)
        .disabled(browser.isLost || browser.view?.bild == nil)
    }

    private var entry: some View {
        let isSecret = field?.geheim == true, isCode = wheel.handover?.kind == .code
        let prompt = field.map { $0.name.isEmpty ? t("Type here", "Hier schreiben") : $0.name } ?? t("Tap a field first", "Erst ein Feld antippen")
        return Group {
            if isSecret && !isCode { SecureField(prompt, text: $text).textContentType(.password) }
            else { TextField(prompt, text: $text).textContentType(isCode ? .oneTimeCode : field?.art == "email" ? .username : nil) }
        }
        .focused($focus, equals: .text)
        .keyboardType(field?.art == "email" ? .emailAddress : field?.art == "tel" ? .phonePad : isCode || field?.art == "number" ? .numberPad : .default)
        .textInputAutocapitalization(.never).autocorrectionDisabled()
        .submitLabel(finishesForm ? .go : .next)
        .onSubmit {
            insert(then: finishesForm ? "Enter" : "Tab")
            focus = .text
        }
        .padding(.horizontal, 15).frame(height: 44).background(Color.sunken, in: .capsule)
        .disabled(field == nil).accessibilityIdentifier("page-text")
    }
    /// The return key goes to the next field, and sends the form from a password or a search.
    private var finishesForm: Bool { field?.geheim == true || field?.art == "search" }

    private func choice(_ field: BrowserView.Field, _ options: [String]) -> some View {
        Menu {
            Picker(field.name, selection: Binding { field.gewaehlt ?? 0 } set: { browser.send(.choose($0)) }) {
                ForEach(Array(options.enumerated()), id: \.offset) { Text($0.element).tag($0.offset) }
            }
        } label: {
            HStack {
                Text(field.gewaehlt.flatMap { options.indices.contains($0) ? options[$0] : nil } ?? t("Choose", "Auswählen")).lineLimit(1)
                Spacer(minLength: 0)
                Image(systemName: "chevron.up.chevron.down").font(.caption)
            }
            .foregroundStyle(.ink).padding(.horizontal, 15).frame(height: 44).background(Color.sunken, in: .capsule)
        }
    }

    private func key(_ symbol: String, _ name: String, press: @escaping () -> Void) -> some View {
        Button(action: press) { Image(systemName: symbol).font(.body.weight(.medium)).frame(width: 44, height: 44).contentShape(.rect) }
            .foregroundStyle(.ink).accessibilityLabel(name)
    }

    // MARK: Actions

    private func take() async { await browser.take(width: space.width, height: space.height, opening: wheel.handover?.page) }

    private func insert(then name: String? = nil) {
        if !text.isEmpty { browser.send(.text(text)) }
        text = ""
        if let name { browser.send(.key(name)) }
    }

    private func finish(_ done: Bool) {
        isClosing = true
        insert()
        focus = nil
        Task {
            await browser.giveBack()
            close(done)
        }
    }

    private func explain(_ problem: BrowserModel.Problem) -> String {
        switch problem {
        case .closed: t("This browser session is closed.", "Diese Browser-Sitzung ist geschlossen.")
        case .refused: t("The page did not accept that.", "Die Seite hat das nicht angenommen.")
        case .unreachable(.server(_, let message?)): message
        case .unreachable: t("The browser cannot be reached.", "Der Browser ist nicht erreichbar.")
        }
    }
    private func retry(_ problem: BrowserModel.Problem) -> (title: String, run: () -> Void)? {
        if case .refused = problem { return nil }
        return (title: t("Try again", "Nochmal"), run: { Task { await take() } })
    }
}

/// Where the finger touched the page. The answer of the page takes a moment.
private struct TouchMark: View {
    @State private var isGone = false
    var body: some View {
        Circle().fill(Color.glow.opacity(0.55)).frame(width: 34, height: 34)
            .scaleEffect(isGone ? 1.7 : 0.5).opacity(isGone ? 0 : 1)
            .onAppear { withAnimation(.easeOut(duration: 0.55)) { isGone = true } }
            .allowsHitTesting(false).accessibilityHidden(true)
    }
}

private struct CompactAction: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.subheadline.weight(.semibold)).foregroundStyle(.onAction)
            .padding(.horizontal, 16).frame(minWidth: 72, minHeight: 44).background(Color.action, in: .capsule)
            .opacity(configuration.isPressed ? 0.75 : 1)
    }
}

extension View {
    /// The browser grows out of its card and goes back into it, where the system can do that.
    @ViewBuilder func browserSource(_ space: Namespace.ID) -> some View {
        if #available(iOS 18, *) { matchedTransitionSource(id: "browser", in: space) } else { self }
    }
    @ViewBuilder func browserZoom(_ space: Namespace.ID) -> some View {
        if #available(iOS 18, *) { navigationTransition(.zoom(sourceID: "browser", in: space)) } else { self }
    }
}


/// The server resumes the waiting turn. No synthetic chat message or tool grant.
struct CloudHandoff: View {
    let chat: ChatModel
    let handover: Handover
    let decide: (Bool) -> Void
    @State private var browser: BrowserModel?
    @State private var wheel: Wheel?

    var body: some View {
        VStack(spacing: 10) {
            if let browser {
                BrowserCard(browser: browser, handover: handover, isLive: false) {
                    wheel = Wheel(browser: browser, handover: handover)
                }
            } else { ProgressView() }
            Button(t("Cancel", "Abbrechen")) { decide(false) }.buttonStyle(.quietWide)
        }
        .task(id: wheel != nil) {
            guard wheel == nil else { return }
            if browser == nil { browser = BrowserModel(service: chat.service, session: handover.session) }
            await browser?.watch { .seconds(4) }
        }
        .fullScreenCover(item: $wheel) { taken in
            BrowserStage(wheel: taken) { done in
                wheel = nil
                if done { decide(true) }
            }
        }
    }
}
