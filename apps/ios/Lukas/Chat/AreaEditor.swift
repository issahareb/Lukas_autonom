// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import ImageIO

struct AreaEditor: View {
    @Environment(AppState.self) private var app
    @Environment(\.dismiss) private var dismiss
    let file: ChatFile
    let chat: ChatModel
    @State private var image: UIImage?
    @State private var area: CGRect?
    @State private var preview: Data?
    @State private var mode = 0
    @State private var instruction = ""
    @State private var failed = false
    @State private var busy = false
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing:18) {
                    if let image {
                        if let preview, let output = UIImage(data:preview) {
                            Image(uiImage:output).resizable().scaledToFit()
                            Button(t("Change selection","Auswahl ändern")) { self.preview = nil }
                            Button(t("Attach edited copy","Bearbeitete Kopie anhängen")) { attach(preview) }
                                .buttonStyle(.borderedProminent).disabled(busy)
                            Text(t("The original stays in its conversation.", "Das Original bleibt in seinem Gespräch.")).font(.footnote)
                        } else {
                            Text(t("Drag over the part you want to change.","Ziehe ein Rechteck über die gewünschte Stelle.")).font(.subheadline)
                            Image(uiImage:image).resizable().scaledToFit()
                                .overlay { selection }
                            Picker(t("Edit","Bearbeiten"),selection:$mode) {
                                Text(t("Crop","Zuschnitt")).tag(0)
                                Text(t("Cover","Abdecken")).tag(1)
                                Text(t("Mark","Markieren")).tag(2)
                            }.pickerStyle(.segmented)
                            if mode == 2 {
                                TextField(t("What should change here?","Was soll hier geändert werden?"),text:$instruction,axis:.vertical)
                                    .textFieldStyle(.roundedBorder)
                                Text(t("Your request will be added to the draft. Check it before sending.", "Der Wunsch wird in den Entwurf eingefügt. Prüfe ihn vor dem Senden.")).font(.footnote)
                            }
                            Button(t("Preview","Vorschau")) { render(image) }.disabled(area == nil).buttonStyle(.borderedProminent)
                        }
                    } else if !failed { ProgressView() }
                    if failed { Text(t("Unable to edit or attach this image.", "Dieses Bild ließ sich nicht bearbeiten oder anhängen.")).foregroundStyle(.red) }
                }.padding()
            }
            .navigationTitle(t("Edit area","Bereich bearbeiten")).navigationBarTitleDisplayMode(.inline)
            .toolbar { Button(t("Close","Schließen")) { dismiss() } }
        }
        .task {
            guard app.chat === chat, let data = try? await chat.service.content(of:file), !Task.isCancelled,
                  let cg = await Task.detached(operation:{ Self.thumbnail(data) }).value else { failed = true; return }
            image = UIImage(cgImage:cg)
        }
        .interactiveDismissDisabled(busy)
        .onChange(of: app.isLocked) { _, value in if value { dismiss() } }
    }

    nonisolated private static func thumbnail(_ data: Data) -> CGImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData,nil) else { return nil }
        return CGImageSourceCreateThumbnailAtIndex(source,0,[
            kCGImageSourceCreateThumbnailFromImageAlways:true,
            kCGImageSourceCreateThumbnailWithTransform:true,
            kCGImageSourceThumbnailMaxPixelSize:3072
        ] as CFDictionary)
    }
    private var selection: some View {
        GeometryReader { geo in
            let w = max(1,geo.size.width), h = max(1,geo.size.height)
            ZStack(alignment:.topLeading) {
                Color.clear
                if let area {
                    Rectangle().strokeBorder(.blue,lineWidth:3).background(.blue.opacity(0.18))
                        .frame(width:area.width*w, height:area.height*h)
                        .offset(x:area.minX*w,y:area.minY*h)
                }
            }.contentShape(Rectangle()).gesture(DragGesture(minimumDistance:3).onChanged { drag in
                let box = CGRect(x:drag.startLocation.x/w,y:drag.startLocation.y/h,width:drag.translation.width/w,height:drag.translation.height/h)
                    .standardized.intersection(CGRect(x:0,y:0,width:1,height:1))
                area = box.width > 0.01 && box.height > 0.01 ? box : nil
            })
        }
    }

    private func render(_ image: UIImage) {
        guard let area else { return }
        let size = image.size
        let box = area.applying(CGAffineTransform(scaleX:size.width,y:size.height)).integral
            .intersection(CGRect(origin:.zero,size:size))
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let result = UIGraphicsImageRenderer(size:mode == 0 ? box.size : size,format:format).image { context in
            image.draw(at:mode == 0 ? CGPoint(x:-box.minX,y:-box.minY) : .zero)
            let g = context.cgContext
            if mode == 1 { g.setFillColor(UIColor.black.cgColor); g.fill(box) }
            if mode == 2 {
                let width = max(3,size.width / 180)
                g.setStrokeColor(UIColor.systemRed.cgColor)
                g.setLineWidth(width)
                g.stroke(box.insetBy(dx:width/2,dy:width/2))
            }
        }
        preview = result.pngData()
        failed = preview == nil
    }
    private func attach(_ data: Data) {
        guard app.chat === chat, !chat.isBusy, !chat.isUploading, chat.pending.count < 5, data.count <= 20*1024*1024 else { failed = true; return }
        busy = true
        Task {
            defer { busy = false }
            let count = chat.pending.count
            await chat.attach([FileToSend(name:"Lukas.png",mimeType:"image/png",data:data)])
            guard app.chat === chat, chat.pending.count > count else { failed = true; return }
            if mode == 2 && !instruction.isEmpty {
                chat.draft += (chat.draft.isEmpty ? "" : "\n") + t("In the red box: ","Im roten Rahmen: ") + instruction
            }
            dismiss()
        }
    }
}