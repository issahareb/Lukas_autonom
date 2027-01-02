// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import AuthenticationServices
import Foundation
import Network
import UIKit

/// Personal only. The server prepares the authorization URL after iOS selects
/// the loopback port. The browser never receives an app-specific URL scheme.
@MainActor
enum PersonalPlanLogin {
    private enum Failure: Error { case listener, authorization, browser, timeout }

    static func authorize(prepare: @MainActor (URL) async throws -> URL) async throws -> URL {
        try Task.checkCancellation()
        guard let window = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene })
            .first(where: { $0.activationState == .foregroundActive && $0.keyWindow != nil })?.keyWindow
        else { throw Failure.browser }
        let attempt = try Attempt(window: window)
        defer { attempt.stop() }
        return try await withTaskCancellationHandler {
            attempt.listen()
            for try await event in attempt.events.stream {
                try Task.checkCancellation()
                switch event {
                case .listening(let redirect):
                    let authorization = try await prepare(redirect)
                    try Task.checkCancellation()
                    try attempt.present(authorization, redirect: redirect)
                case .returned(let url):
                    return url
                }
            }
            throw CancellationError()
        } onCancel: {
            Task { @MainActor in attempt.stop(CancellationError()) }
        }
    }

    private enum Event: Sendable { case listening(URL), returned(URL) }

    @MainActor
    private final class Attempt: NSObject, ASWebAuthenticationPresentationContextProviding {
        let events = AsyncThrowingStream<Event, Error>.makeStream()
        private let socket: NWListener
        private var browser: ASWebAuthenticationSession?
        private let window: UIWindow
        private var timer: Task<Void, Never>?
        private var clients = [UUID: NWConnection]()
        private var origin = ""
        private var state: String?
        private var stopped = false

        init(window: UIWindow) throws {
            self.window = window
            let tcp = NWParameters.tcp
            tcp.requiredLocalEndpoint = .hostPort(host: .ipv4(.loopback), port: .any)
            tcp.requiredInterfaceType = .loopback
            socket = try NWListener(using: tcp)
            super.init()
        }

        func listen() {
            socket.stateUpdateHandler = { [weak self] status in
                Task { @MainActor [weak self] in
                    guard let self, !self.stopped else { return }
                    switch status {
                    case .ready where self.origin.isEmpty:
                        guard let port = self.socket.port, port.rawValue > 0 else { self.stop(Failure.listener); return }
                        self.origin = "127.0.0.1:\(port.rawValue)"
                        self.deadline(.seconds(240))
                        guard let url = URL(string: "http://\(self.origin)/auth/callback") else {
                            self.stop(Failure.listener)
                            return
                        }
                        self.events.continuation.yield(.listening(url))
                    case .failed, .cancelled: self.stop(Failure.listener)
                    default: break
                    }
                }
            }
            socket.newConnectionHandler = { [weak self] connection in
                Task { @MainActor [weak self] in
                    guard let self, !self.stopped, self.state != nil, self.clients.count < 8,
                          case .hostPort(.ipv4(let peer), _) = connection.endpoint, peer.isLoopback
                    else { connection.cancel(); return }
                    let id = UUID()
                    self.clients[id] = connection
                    connection.start(queue: .main)
                    self.read(id, Data())
                    DispatchQueue.main.asyncAfter(deadline: .now() + 4) { [weak self] in
                        self?.clients.removeValue(forKey: id)?.cancel()
                    }
                }
            }
            deadline(.seconds(12))
            socket.start(queue: .main)
        }

        private func deadline(_ delay: Duration) {
            timer?.cancel()
            timer = Task { [weak self] in
                do { try await Task.sleep(for: delay) } catch { return }
                self?.stop(Failure.timeout)
            }
        }

        func stop(_ error: Error? = nil) {
            guard !stopped else { return }
            stopped = true
            state = nil
            timer?.cancel()
            socket.cancel()
            for connection in clients.values { connection.cancel() }
            clients.removeAll()
            events.continuation.finish(throwing: error)
            browser?.cancel()
            browser = nil
        }

        func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
            window
        }

        func present(_ url: URL, redirect: URL) throws {
            guard !stopped else { throw Failure.listener }
            guard url.absoluteString.hasPrefix("https://auth.openai.com/api/accounts/authorize?"),
                  let fields = Self.fields(url), fields["redirect_uri"] == redirect.absoluteString,
                  let flow = fields["state"], !flow.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            else { throw Failure.authorization }
            guard window.windowScene?.activationState == .foregroundActive else { throw Failure.browser }
            state = flow
            // Only the local HTTP listener consumes redirects. Dismissal cancels the wait.
            let session = ASWebAuthenticationSession(url: url, callbackURLScheme: nil) { [weak self] _, error in
                let cancelled = (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin
                Task { @MainActor [weak self] in
                    if cancelled { self?.stop(CancellationError()) } else { self?.stop(Failure.browser) }
                }
            }
            browser = session
            session.presentationContextProvider = self
            session.prefersEphemeralWebBrowserSession = true
            guard session.start() else { throw Failure.browser }
        }

        private static func fields(_ url: URL) -> [String: String]? {
            guard url.fragment == nil,
                  let items = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return nil }
            var result: [String: String] = [:]
            for item in items {
                guard result[item.name] == nil else { return nil }
                result[item.name] = item.value ?? ""
            }
            return result
        }

        private func read(_ id: UUID, _ received: Data) {
            let remaining = 16_384 - received.count
            clients[id]?.receive(minimumIncompleteLength: 1, maximumLength: remaining) { [weak self] chunk, _, eof, error in
                Task { @MainActor [weak self] in
                    guard let self, let client = self.clients[id] else { return }
                    let packet = received + (chunk ?? Data())
                    if error == nil, !eof, let chunk, !chunk.isEmpty, chunk.count < remaining,
                       packet.range(of: Data([13, 10, 13, 10])) == nil {
                        self.read(id, packet)
                        return
                    }
                    self.clients.removeValue(forKey: id)
                    guard error == nil, let callback = self.validate(packet) else { client.cancel(); return }
                    let reply = "HTTP/1.1 204 No Content\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n"
                    client.send(content: Data(reply.utf8), completion: .contentProcessed { _ in client.cancel() })
                    self.events.continuation.yield(.returned(callback))
                    self.stop()
                }
            }
        }

        private func validate(_ packet: Data) -> URL? {
            guard let state, let separator = packet.range(of: Data([13, 10, 13, 10])),
                  separator.upperBound == packet.endIndex,
                  let head = String(data: packet.prefix(upTo: separator.lowerBound), encoding: .utf8) else { return nil }
            let lines = head.components(separatedBy: "\r\n")
            let request = lines[0].components(separatedBy: " ")
            guard request.count == 3, request[0] == "GET", request[2] == "HTTP/1.1",
                  request[1].hasPrefix("/auth/callback?") else { return nil }
            var matched = false
            for line in lines.dropFirst() {
                guard let colon = line.firstIndex(of: ":"), colon != line.startIndex,
                      !line[..<colon].contains(where: \.isWhitespace) else { return nil }
                let key = line[..<colon].lowercased()
                if key == "transfer-encoding" { return nil }
                let value = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
                if key == "content-length", value != "0" { return nil }
                if key == "host" {
                    guard !matched, value == origin else { return nil }
                    matched = true
                }
            }
            guard matched, let url = URL(string: "http://\(origin)\(request[1])", encodingInvalidCharacters: false),
                  Self.fields(url)?["state"] == state else { return nil }
            return url
        }
    }
}
