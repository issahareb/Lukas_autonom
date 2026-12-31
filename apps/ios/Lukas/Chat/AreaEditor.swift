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
    @State private var proposed: GenerativePatch?
    @State private var operation: Task<Void,Never>?
    @State private var editMessage: String?
    @State private var savedResult: (selection: CGRect, text: String, data: Data)?
    private var canRequest: Bool {
        app.cloud != nil && app.account != nil && app.account?.guest == nil && app.account?.aiAllowed != false &&
        app.newProviders.isEmpty && !app.isLocked && !app.isSignedOut && app.chat === chat && !app.isDemo
    }
    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(spacing:18) {
                    if let image {
                        if let proposed {
                            confirm(proposed, image:image)
                        } else if let preview, let output = UIImage(data:preview) {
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
                                if canRequest { Text(t("AI","KI")).tag(3) }
                            }.pickerStyle(.segmented)
                            if mode == 2 || mode == 3 {
                                TextField(t("What should change here?","Was soll hier geändert werden?"),text:$instruction,axis:.vertical)
                                    .textFieldStyle(.roundedBorder)
                                if mode == 2 { Text(t("Your request will be added to the draft. Check it before sending.", "Der Wunsch wird in den Entwurf eingefügt. Prüfe ihn vor dem Senden.")).font(.footnote) }
                                else {
                                    Text(t("Review the crop first. Generating a result uses your allowance or your own API key.",
                                           "Prüfe zuerst den Ausschnitt. Die Generierung nutzt dein Kontingent oder deinen eigenen API-Schlüssel.")).font(.footnote)
                                    if instruction.utf8.count > 600 { Text(t("Shorten the instruction.","Kürze die Anweisung.")).foregroundStyle(.red) }
                                }
                            }
                            if mode == 3 {
                                Button(t("Review crop","Ausschnitt prüfen")) { prepare(image) }
                                    .disabled(!canRequest || area == nil || instruction.utf8.count > 600 || instruction.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty)
                                    .buttonStyle(.borderedProminent)
                            } else {
                                Button(t("Preview","Vorschau")) { render(image) }.disabled(area == nil).buttonStyle(.borderedProminent)
                            }
                        }
                    } else if !failed { ProgressView() }
                    if let editMessage { Text(editMessage).font(.footnote).foregroundStyle(.red) }
                    if failed { Text(t("Unable to edit or attach this image.", "Dieses Bild ließ sich nicht bearbeiten oder anhängen.")).foregroundStyle(.red) }
                }.padding().disabled(busy)
                if busy {
                    ProgressView()
                    if operation != nil { Button(t("Cancel","Abbrechen"),role:.cancel) { cancelEdit() } }
                }
            }
            .navigationTitle(t("Edit area","Bereich bearbeiten")).navigationBarTitleDisplayMode(.inline)
            .toolbar { Button(t("Close","Schließen")) { cancelEdit(); dismiss() }.disabled(busy && operation == nil) }
        }
        .task {
            guard app.chat === chat, let data = try? await chat.service.content(of:file), !Task.isCancelled,
                  let cg = await Task.detached(operation:{ Self.thumbnail(data) }).value else { failed = true; return }
            image = UIImage(cgImage:cg)
        }
        .interactiveDismissDisabled(busy)
        .onChange(of: app.isLocked) { _, value in if value { cancelEdit(); dismiss() } }
        .onChange(of: canRequest) { _, ready in if mode == 3 && !ready { cancelEdit(); dismiss() } }
        .onChange(of: app.chat.map { ObjectIdentifier($0) }) { _,_ in cancelEdit(); dismiss() }
        .onChange(of: app.cloud.map { ObjectIdentifier($0) }) { _,_ in cancelEdit(); dismiss() }
        .onDisappear { cancelEdit() }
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

    @ViewBuilder private func confirm(_ patch: GenerativePatch, image: UIImage) -> some View {
        if let source = UIImage(data:patch.source) {
            Image(uiImage:source).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius:12))
            Text(patch.prompt).font(.headline)
            Text(t("This crop, selection mask and instruction go to OpenAI through LUKAS Cloud. The result is a preview. The original stays unchanged.",
                   "Dieser Ausschnitt, die Auswahlmaske und deine Anweisung gehen über LUKAS Cloud an OpenAI. Du erhältst eine Vorschau. Das Original bleibt erhalten."))
            if patch.offer.own {
                Text(t("OpenAI charges your own API key.", "OpenAI rechnet über deinen eigenen API-Schlüssel ab.")).bold()
            } else {
                Text(t("Uses the LUKAS allowance. Temporary reservation in USD ", "Nutzt dein LUKAS-Kontingent. Vorläufige Reservierung in USD ") +
                     (Double(patch.offer.reserveMicros) / 1_000_000).formatted(.number.precision(.fractionLength(3))))
            }
            Text(t("One low-cost edit. If interrupted after sending, usage may still be counted.",
                   "Eine Bearbeitung im Sparmodus. Bei Abbruch nach dem Senden kann trotzdem Verbrauch anfallen.")).font(.footnote)
            Button(t("Agree and generate once","Zustimmen und einmal generieren")) { generate(patch, image:image) }
                .buttonStyle(.borderedProminent)
            Button(t("Back to selection","Zur Auswahl")) { proposed = nil }
        }
    }

    private func cancelEdit() {
        guard let operation else { return }
        operation.cancel()
        self.operation = nil
        proposed = nil
        busy = false
        editMessage = t("Cancelled. An edit already sent may count towards usage.",
                        "Abgebrochen. Eine bereits gesendete Bearbeitung kann als Verbrauch zählen.")
    }

    private func prepare(_ original: UIImage) {
        guard !busy, canRequest, let cloud = app.cloud, let area else { return }
        let text = instruction.trimmingCharacters(in:.whitespacesAndNewlines)
        failed = false
        editMessage = nil
        if let savedResult, savedResult.selection == area, savedResult.text == text {
            preview = savedResult.data
            return
        }
        busy = true
        operation = Task { @MainActor in
            defer { if !Task.isCancelled { busy = false; operation = nil } }
            do {
                let offer = try await cloud.imageEditOffer()
                guard !Task.isCancelled, app.cloud === cloud, canRequest else { return }
                proposed = GenerativePatch.prepare(original, selection:area, prompt:text, offer:offer)
                failed = proposed == nil
            } catch {
                if !Task.isCancelled {
                    editMessage = t("Editing unavailable. Check your allowance and OpenAI access. No image sent.",
                                    "Bearbeitung nicht verfügbar. Prüfe Kontingent und OpenAI-Zugang. Kein Bild gesendet.")
                }
            }
        }
    }

    private func generate(_ patch: GenerativePatch, image: UIImage) {
        guard !busy, canRequest, let cloud = app.cloud, let area, proposed?.requestID == patch.requestID else { return }
        busy = true
        editMessage = nil
        operation = Task { @MainActor in
            defer { if !Task.isCancelled { busy = false; operation = nil; proposed = nil } }
            do {
                try Task.checkCancellation()
                guard app.cloud === cloud, canRequest else { return }
                let data = try await cloud.editArea(image:patch.source, mask:patch.mask, prompt:patch.prompt,
                                                    requestID:patch.requestID, approved:patch.offer)
                guard !Task.isCancelled, app.cloud === cloud, canRequest else { return }
                guard let result = patch.apply(data, to:image) else { throw CocoaError(.fileReadCorruptFile) }
                savedResult = (area,patch.prompt,result)
                preview = result
            } catch {
                if !Task.isCancelled {
                    editMessage = t("No result. No automatic retry. An edit already sent may count towards usage.",
                                    "Kein Ergebnis. Keine automatische Wiederholung. Eine gesendete Bearbeitung kann als Verbrauch zählen.")
                }
            }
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