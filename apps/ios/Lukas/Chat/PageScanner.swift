// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import VisionKit

struct PageScanner: UIViewControllerRepresentable {
    let finish: (Result<Data, Error>?) -> Void
    func makeCoordinator() -> Coordinator { Coordinator(finish) }
    func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
        let camera = VNDocumentCameraViewController()
        camera.delegate = context.coordinator
        return camera
    }
    func updateUIViewController(_ controller: VNDocumentCameraViewController, context: Context) {}

    @MainActor final class Coordinator: NSObject, @MainActor VNDocumentCameraViewControllerDelegate {
        let finish: (Result<Data, Error>?) -> Void
        init(_ finish: @escaping (Result<Data, Error>?) -> Void) { self.finish = finish }
        func documentCameraViewControllerDidCancel(_ controller: VNDocumentCameraViewController) { finish(nil) }
        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFailWithError error: any Error) {
            finish(.failure(error))
        }
        func documentCameraViewController(_ controller: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
            guard (1...24).contains(scan.pageCount) else { finish(.failure(CocoaError(.fileReadTooLarge))); return }
            Task {
                // Yield between pages. No uncompressed camera photos are kept after each iteration.
                var pages: [Data] = []
                var total = 0
                for index in 0..<scan.pageCount {
                    let jpg: Data? = autoreleasepool {
                        let source = scan.imageOfPage(at:index)
                        let factor = min(1,1800 / max(1,max(source.size.width,source.size.height)))
                        let size = CGSize(width:source.size.width * factor,height:source.size.height * factor)
                        guard size.width > 0, size.height > 0 else { return nil }
                        let format = UIGraphicsImageRendererFormat()
                        format.scale = 1
                        format.opaque = true
                        return UIGraphicsImageRenderer(size:size,format:format).jpegData(withCompressionQuality:0.73) { _ in
                            source.draw(in:CGRect(origin:.zero,size:size))
                        }
                    }
                    guard let jpg, total + jpg.count <= 20 * 1024 * 1024 else { finish(.failure(CocoaError(.fileReadTooLarge))); return }
                    pages.append(jpg)
                    total += jpg.count
                    await Task.yield()
                }
                var count = 0
                let pdf = UIGraphicsPDFRenderer(bounds:CGRect(x:0,y:0,width:595,height:842)).pdfData { pdf in
                    for jpg in pages {
                        autoreleasepool {
                            guard let page = UIImage(data:jpg) else { return }
                            let bounds = CGRect(x:0,y:0,width:page.size.width / 2,height:page.size.height / 2)
                            pdf.beginPage(withBounds:bounds,pageInfo:[:])
                            page.draw(in:bounds)
                            count += 1
                        }
                    }
                }
                guard count == pages.count, pdf.count <= 20 * 1024 * 1024 else { finish(.failure(CocoaError(.fileReadTooLarge))); return }
                finish(.success(pdf))
            }
        }
    }
}
