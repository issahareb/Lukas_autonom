// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import AVFoundation
import LukasKit
import SwiftUI
import VisionKit

/// Reads the QR code from the dashboard. Any other code is ignored.
struct ScannerView: View {
    let found: (Pairing) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var allowed: Bool?

    var body: some View {
        NavigationStack {
            Group {
                if allowed == true { Camera(found: found).ignoresSafeArea(edges: .bottom) }
                else if allowed == false {
                    ContentUnavailableView {
                        Label(t("No access to the camera", "Kein Zugriff auf die Kamera"), systemImage: "camera")
                    } description: { Text(t("Allow it in the settings or type in address and code.", "Erlaube ihn in den Einstellungen oder tippe Adresse und Code ein.")) }
                    actions: { Button(t("Open settings", "Einstellungen öffnen")) { if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) } } }
                } else { ProgressView() }
            }
            .navigationTitle(t("Scan code", "Code scannen")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(t("Cancel", "Abbrechen")) { dismiss() } } }
        }
        .task { allowed = await AVCaptureDevice.requestAccess(for: .video) }
    }

    private struct Camera: UIViewControllerRepresentable {
        let found: (Pairing) -> Void
        func makeCoordinator() -> Coordinator { Coordinator(found) }
        func makeUIViewController(context: Context) -> DataScannerViewController {
            let scanner = DataScannerViewController(recognizedDataTypes: [.barcode(symbologies: [.qr])], isHighlightingEnabled: true)
            scanner.delegate = context.coordinator
            return scanner
        }
        func updateUIViewController(_ scanner: DataScannerViewController, context: Context) { try? scanner.startScanning() }
        static func dismantleUIViewController(_ scanner: DataScannerViewController, coordinator: Coordinator) { scanner.stopScanning() }

        @MainActor final class Coordinator: NSObject, DataScannerViewControllerDelegate {
            private let found: (Pairing) -> Void
            private var isDone = false
            init(_ found: @escaping (Pairing) -> Void) { self.found = found }
            func dataScanner(_ scanner: DataScannerViewController, didAdd items: [RecognizedItem], allItems: [RecognizedItem]) {
                for case .barcode(let code) in items where !isDone {
                    guard let pairing = code.payloadStringValue.flatMap(Pairing.init) else { continue }
                    isDone = true
                    UINotificationFeedbackGenerator().notificationOccurred(.success)
                    found(pairing)
                }
            }
        }
    }
}
