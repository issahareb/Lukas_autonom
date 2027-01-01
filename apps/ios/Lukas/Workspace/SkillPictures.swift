// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI
import PhotosUI
import ImageIO
import UniformTypeIdentifiers
import LukasKit

enum SkillArtwork {
    // Decode at reduced size, apply orientation and write fresh JPEGs with no source metadata.
    static func jpeg(_ input: Data) -> Data? {
        guard input.count <= 30*1024*1024,
              let source = CGImageSourceCreateWithData(input as CFData,nil),
              CGImageSourceGetCount(source) >= 1 else { return nil }
        for pixels in [1200,900,640,440] {
            let options: [CFString:Any] = [kCGImageSourceCreateThumbnailFromImageAlways:true,
                kCGImageSourceCreateThumbnailWithTransform:true,kCGImageSourceThumbnailMaxPixelSize:pixels,
                kCGImageSourceShouldCacheImmediately:true]
            guard let preview=CGImageSourceCreateThumbnailAtIndex(source,0,options as CFDictionary) else { continue }
            let buffer=NSMutableData()
            guard let encoder=CGImageDestinationCreateWithData(buffer as CFMutableData,UTType.jpeg.identifier as CFString,1,nil) else { return nil }
            CGImageDestinationAddImage(encoder,preview,[kCGImageDestinationLossyCompressionQuality:0.76] as CFDictionary)
            if CGImageDestinationFinalize(encoder), buffer.length<=163840 { return buffer as Data }
        }
        return nil
    }
}

struct SamplePicker: View {
    @Binding var pictures: [Data]
    @Binding var loading: Bool
    @State private var choices: [PhotosPickerItem] = []
    @State private var failed = false
    var body: some View {
        Section(t("Example images","Beispielbilder")) {
            if !pictures.isEmpty {
                ScrollView(.horizontal) {
                    HStack(alignment:.top,spacing:12) {
                        ForEach(pictures.indices,id:\.self) { i in
                            if let photo=UIImage(data:pictures[i]) {
                                VStack {
                                    Image(uiImage:photo).resizable().scaledToFit().frame(width:180,height:160)
                                        .clipShape(RoundedRectangle(cornerRadius:16))
                                    Button(t("Remove","Entfernen"),role:.destructive) { pictures.remove(at:i) }
                                        .buttonStyle(.borderless).disabled(loading)
                                }
                            }
                        }
                    }
                }
            }
            if loading { ProgressView() }
            let count = pictures.count
            if count<4 {
                PhotosPicker(selection:$choices,maxSelectionCount:4-count,selectionBehavior:.ordered,matching:.images) {
                    Label(t("Add photos · \(count)/4","Fotos hinzufügen · \(count)/4"),systemImage:"photo.badge.plus")
                }.disabled(loading)
            }
            if failed { Text(t("One or more images could not be processed.", "Ein oder mehrere Bilder konnten nicht verarbeitet werden.")).foregroundStyle(.red) }
            Text(t("The first photo is the cover. All previews will be visible before purchase. Only share images you may publish. Remove private details from screenshots.",
                   "Das erste Foto ist das Titelbild. Alle Beispiele sind vor dem Kauf sichtbar. Nutze nur Bilder, die du veröffentlichen darfst. Schwärze private Angaben in Screenshots.")).font(.footnote)
        }
        .task(id:choices) {
            guard !choices.isEmpty else { return }
            loading=true; failed=false
            defer { loading=false }
            for choice in choices {
                guard !Task.isCancelled,pictures.count<4 else { return }
                guard let raw=try? await choice.loadTransferable(type:Data.self),
                      let image=await Task.detached(priority:.utility,operation:{SkillArtwork.jpeg(raw)}).value
                else { failed=true;continue }
                guard !Task.isCancelled else { return }
                pictures.append(image)
            }
            choices=[]
        }
    }
}

struct RemoteSample: View {
    let model: DeskModel
    let id: UUID
    let size: CGFloat
    @State private var photo: UIImage?
    @State private var failure=false
    var body: some View {
        Group {
            if let photo { Image(uiImage:photo).resizable().scaledToFit() }
            else if failure { Image(systemName:"photo.badge.exclamationmark") }
            else { ProgressView() }
        }
        .frame(width:size,height:size).clipShape(RoundedRectangle(cornerRadius:min(18,size/4)))
        .task(id:id) {
            photo=nil;failure=false
            if let data=try? await model.cloud.workspace.photo(id),let image=UIImage(data:data),model.current,!Task.isCancelled { photo=image }
            else { failure=true }
        }
    }
}
