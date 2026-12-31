// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// One session for requests and for the open answer line. Redirects to another
/// place are refused, because the access code would travel along.
final class Transport: NSObject, URLSessionDataDelegate, @unchecked Sendable {
    typealias Body = AsyncThrowingStream<Data, any Error>
    private struct Sink {
        var head: CheckedContinuation<HTTPURLResponse, any Error>?
        var body: Body.Continuation
    }

    private let lock = NSLock()
    private var sinks: [Int: Sink] = [:]
    private var session: URLSession!

    override init() {
        super.init()
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 45
        configuration.timeoutIntervalForResource = 6 * 60 * 60
        configuration.httpShouldSetCookies = false
        configuration.httpCookieAcceptPolicy = .never
        configuration.urlCache = nil
        session = URLSession(configuration: configuration, delegate: self, delegateQueue: nil)
    }

    /// The session holds on to its delegate until it is told to stop.
    func close() { session.invalidateAndCancel() }

    #if os(iOS)
    func liveSocket(_ request: URLRequest) -> URLSessionWebSocketTask {
        session.webSocketTask(with: request)
    }
    #endif

    func open(_ request: URLRequest) async throws -> (HTTPURLResponse, Body) {
        let (body, continuation) = Body.makeStream()
        let task = session.dataTask(with: request)
        continuation.onTermination = { reason in
            if case .cancelled = reason { task.cancel() }
        }
        let head: HTTPURLResponse = try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { head in
                lock.withLock { sinks[task.taskIdentifier] = Sink(head: head, body: continuation) }
                task.resume()
            }
        } onCancel: { task.cancel() }
        return (head, body)
    }

    func load(_ request: URLRequest, limit: Int) async throws -> (HTTPURLResponse, Data) {
        let (head, body) = try await open(request)
        var data = Data()
        for try await piece in body {
            data.append(piece)
            if data.count > limit { throw LukasError.server(status: head.statusCode, message: nil) }
        }
        return (head, data)
    }

    private func update(_ task: URLSessionTask, _ change: (inout Sink) -> Void) {
        lock.withLock {
            guard var sink = sinks[task.taskIdentifier] else { return }
            change(&sink)
            sinks[task.taskIdentifier] = sink
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                    completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void) {
        update(dataTask) { sink in
            if let response = response as? HTTPURLResponse { sink.head?.resume(returning: response) }
            else { sink.head?.resume(throwing: LukasError.notLukas) }
            sink.head = nil
        }
        completionHandler(.allow)
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        update(dataTask) { $0.body.yield(data) }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: (any Error)?) {
        guard let sink = lock.withLock({ sinks.removeValue(forKey: task.taskIdentifier) }) else { return }
        if let error {
            let reason: any Error = (error as? URLError)?.code == .cancelled ? CancellationError() : LukasError.offline
            sink.head?.resume(throwing: reason)
            sink.body.finish(throwing: reason)
        } else {
            sink.head?.resume(throwing: LukasError.notLukas)
            sink.body.finish()
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
