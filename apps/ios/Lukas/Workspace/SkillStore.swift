// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI
import StoreKit

struct SkillStore: View {
    let model: DeskModel
    @State private var search=""
    @State private var restoring=false
    @State private var notice=""
    var body: some View {
        List {
            if let state=model.value {
                Section {
                    NavigationLink { SubmitSkill(model:model) } label: { Label(t("Offer a skill","Skill anbieten"),systemImage:"plus.circle") }
                    NavigationLink(t("My listings and purchases","Meine Angebote und Käufe")) {
                        List {
                            ForEach(state.offers.filter { $0.mine || $0.installed != nil || ($0.paid && $0.entitled) },id:\.edition) { item in row(item) }
                            ForEach(state.proceeds,id:\.currency) { entry in
                                LabeledContent(t("Creator share · minor units","Erstelleranteil · kleinste Währungseinheit"),value:entry.minor+" "+entry.currency)
                            }
                            Text(t("Apple proceeds booked. No transfer initiated.", "Gebuchte Apple-Erlöse. Keine Überweisung ausgelöst.")).font(.footnote)
                            if let web=state.webEarnings?.first, let gross=Int(web.gross), let commission=Int(web.commission) {
                                LabeledContent(t("Web sales after refunds","Webumsatz nach Erstattungen"),value:euros(gross))
                                LabeledContent(t("Platform fee","Plattformgebühr"),value:euros(commission))
                                Text(t("Before payment fees and taxes. Your payment provider handles payouts.",
                                       "Vor Zahlungsgebühren und Steuern. Auszahlungen verwaltet dein Zahlungsanbieter.")).font(.footnote)
                            }
                        }
                    }
                    if state.mode != "off" {
                        Button(t("Restore skill purchases","Skill-Käufe wiederherstellen")) { restore() }.disabled(restoring)
                        if !notice.isEmpty { Text(notice) }
                    }
                }
                if model.owner {
                    Section(t("Review queue","Prüfliste")) {
                        ForEach(state.offers.filter { $0.state=="pending" || $0.reports>0 },id:\.edition) { item in row(item) }
                    }
                }
                Section {
                    Link(t("Contact Hareb Digital", "Kontakt zu Hareb Digital"),destination: URL(string:"https://hareb.digital/")!)
                }
                Section(t("Discover","Entdecken")) {
                    ForEach(state.offers.filter { $0.state=="listed" && !$0.hidden && !$0.withdrawn &&
                        (search.isEmpty || ($0.title+" "+($0.author ?? "")+" "+$0.summary).localizedCaseInsensitiveContains(search)) },id:\.edition) { item in row(item) }
                }
            }
        }
        .scrollContentBackground(.hidden).background(Color.paper)
        .listSectionSpacing(16).tint(.glowText)
        .navigationTitle(t("Skills","Skills")).searchable(text:$search).refreshable { await model.reload() }
    }
    private func row(_ item:DeskState.Offer)->some View {
        NavigationLink {
            ListingDetails(model:model,edition:item.edition)
        } label: {
            HStack(spacing:12) {
                if let cover=item.photos.first {
                    RemoteSample(model:model,id:cover,size:64).clipShape(.rect(cornerRadius: 16, style: .continuous))
                } else {
                    RowSymbol(name: "graduationcap", color: .ink, surface: .sunken)
                }
                VStack(alignment:.leading,spacing:4) {
                    Text(item.title).font(.headline)
                    Text(item.summary).font(.subheadline).foregroundStyle(.secondary).lineLimit(2)
                    Text(item.paid ? t("One-time purchase","Einmalkauf") : t("Free","Kostenlos")).font(.caption.bold()).foregroundStyle(.glowText)
                    if item.installed != nil && item.installed_version != item.edition && item.state=="listed" { Text(t("Update available","Update verfügbar")).font(.caption) }
                }
            }
        }
    }
    private func restore() {
        restoring=true
        Task {
            defer { restoring=false }
            do {
                try await AppStore.sync()
                var count=0
                for await verification in StoreKit.Transaction.currentEntitlements {
                    guard case .verified(let tx)=verification, tx.productType == .nonConsumable, tx.productID.hasPrefix("digital.hareb.lukas.skill."),
                          tx.appAccountToken==model.account, model.current else { continue }
                    try await model.cloud.workspace.receipt(verification.jwsRepresentation)
                    await tx.finish()
                    count+=1
                }
                notice=t("Restored purchases · \(count)","Wiederhergestellte Käufe · \(count)")
                await model.reload()
            } catch { model.issue=SignInChoices.explain(error) }
        }
    }
}

private func euros(_ cents: Int) -> String {
    (Decimal(cents) / 100).formatted(.currency(code:"EUR"))
}

private struct PricePreview: View {
    let model: DeskModel
    let cents: Int?
    @Binding var quote: SkillPriceQuote?
    @State private var failed = false
    var body: some View {
        Group {
            if let cents, let quote, quote.target == cents {
                let tier = quote.current
                LabeledContent(t("Platform fee","Provision"),value:"\(tier.bps / 100) %")
                LabeledContent(t("Apple price estimate","Apple-Richtpreis"),value:euros(tier.apple.gross))
                Text(t("Estimate for Germany with \(tier.apple.vatBps/100)% VAT and \(tier.apple.appleBps/100)% Apple fee. The actual price depends on StoreKit.",
                       "Schätzung für Deutschland mit \(tier.apple.vatBps/100) % USt. und \(tier.apple.appleBps/100) % Apple-Provision. Den tatsächlichen Preis bestimmt StoreKit.")).font(.footnote)
                if quote.webConfigured {
                    LabeledContent(t("Calculated web price","Kalkulierter Webpreis"),value:euros(tier.web.gross))
                    LabeledContent(t("Estimated processing","Geschätzte Zahlungsgebühr"),value:euros(tier.web.processor))
                    LabeledContent(t("Platform share","Anteil Hareb Digital"),value:euros(tier.web.platform))
                    LabeledContent(t("Estimated earnings","Voraussichtlicher Erlös"),value:euros(tier.web.creator))
                    if tier.bps == 0 {
                        LabeledContent(t("Web price after promotion","Webpreis nach der Aktion"),value:euros(quote.regular.web.gross))
                    }
                }
                if tier.bps == 0 {
                    LabeledContent(t("Later Apple estimate","Späterer Apple-Richtpreis"),value:euros(quote.regular.apple.gross))
                }
            } else if failed {
                Text(t("Price unavailable. Change the amount to retry.","Preis nicht verfügbar. Ändere den Betrag für einen neuen Versuch."))
            } else if cents != nil {
                ProgressView()
            }
        }.task(id:cents) {
            failed=false
            quote=nil
            guard let cents else { return }
            do {
                try await Task.sleep(nanoseconds:350_000_000)
                let value=try await model.cloud.workspace.priceQuote(cents)
                guard !Task.isCancelled,model.current else { return }
                quote=value
            } catch { if !Task.isCancelled { failed=true } }
        }
    }
}

struct SubmitSkill: View {
    let model: DeskModel
    @Environment(\.dismiss) private var dismiss
    @State private var skill=""
    @State private var summary=""
    @State private var paid=false
    @State private var wish=""
    @State private var quote: SkillPriceQuote?
    private var target: Int? {
        let amount=wish.replacingOccurrences(of:",",with:".")
        guard amount.range(of:#"^[0-9]{1,6}(\.[0-9]{1,2})?$"#,options:.regularExpression) != nil,
              let value=Decimal(string:amount,locale:Locale(identifier:"en_US_POSIX")), value > 0 else { return nil }
        return NSDecimalNumber(decimal:value * 100).intValue
    }
    @State private var photos:[Data]=[]
    @State private var loading=false
    @State private var confirm=false
    private var allowed:[LukasCloud.Skill] { model.skills.filter { !$0.imported && $0.scope=="private" } }
    var body: some View {
        Form {
            Section(t("Skill","Skill")) {
                Picker(t("My private workflows","Meine privaten Abläufe"),selection:$skill) {
                    Text(t("Choose","Auswählen")).tag("")
                    ForEach(allowed) { item in Text(item.title).tag(item.id) }
                }
                if allowed.isEmpty { Text(t("First save a private skill of your own.","Speichere zuerst einen eigenen privaten Skill.")) }
                Picker(t("Access","Zugang"),selection:$paid) {
                    Text(t("Free","Kostenlos")).tag(false)
                    Text(t("One-time purchase","Einmalkauf")).tag(true)
                }.pickerStyle(.segmented)
                if paid {
                    TextField(t("Desired earnings in EUR","Wunscherlös in Euro"),text:$wish).keyboardType(.decimalPad)
                    Text(t("One approved Apple product per skill. From the first sale, the creator receives 95% of settled net proceeds and Hareb Digital receives 5%. The price comes from Apple.",
                           "Ein freigegebenes Apple-Produkt pro Skill. Ab dem ersten Verkauf gehen 95 % des abgerechneten Nettoerlöses an den Ersteller und 5 % an Hareb Digital. Apple liefert den Preis.")).font(.footnote)
                }
                Text(t("Updates keep the original access type. The current public preview is replaced after approval.",
                       "Updates behalten die ursprüngliche Zugangsart. Nach der Freigabe ersetzen sie die bisherige Vorschau.")).font(.footnote)
                TextField(t("What does this workflow achieve?","Was erreicht dieser Ablauf?"),text:$summary,axis:.vertical)
            }
            SamplePicker(pictures:$photos,loading:$loading)
            if let selected=allowed.first(where: { $0.id==skill }) {
                Section(t("Review before submitting","Vor Einreichung prüfen")) {
                    Text(selected.sharedTitle).bold()
                    ForEach(selected.sharedSteps.indices,id:\.self) { Text(selected.sharedSteps[$0]) }
                    Text(t("Only these steps go into the listing. Your private notes and conversations stay private.",
                           "Nur diese Schritte kommen ins Angebot. Deine privaten Notizen und Gespräche bleiben privat.")).font(.footnote)
                    Button(t("Submit for review","Zur Prüfung einreichen")) { confirm=true }
                        .disabled(loading || (paid && (target == nil || quote?.target != target)) || summary.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || summary.utf16.count>400)
                        .confirmationDialog(t("Submit this version including its public example images?", "Diese Fassung mit öffentlichen Beispielbildern einreichen?"),isPresented:$confirm,titleVisibility:.visible) {
                            Button(t("Submit","Einreichen")) {
                                var fields: [String:Any]=["skill":selected.id,"paid":paid,"summary":summary,
                                    "photos":photos.map { $0.base64EncodedString() },"confirmed":true]
                                if paid {
                                    guard let target, quote?.target == target else { return }
                                    fields["targetEUR"]=String(target)
                                }
                                model.send(.market,"submit",fields) { dismiss() }
                            }
                        }
                }
            }
        }.navigationTitle(t("Offer a skill","Skill anbieten"))
    }
}

struct ListingDetails: View {
    let model: DeskModel
    let edition: UUID
    @Environment(\.purchase) private var purchase
    @Environment(\.dismiss) private var dismiss
    @State private var product: Product?
    @State private var sku=""
    @State private var reviewQuote: SkillPriceQuote?
    @State private var buying=false
    @State private var pending=false
    @State private var confirmSync=false
    @State private var confirmWithdraw=false
    private var item: DeskState.Offer? { model.value?.offers.first { $0.edition==edition } }
    var body: some View {
        List {
            if let item {
                Section {
                    Text(item.title).font(.title2.bold())
                    if let profile=item.profile,let name=item.author,!name.isEmpty {
                        NavigationLink { CreatorPage(model:model,profile:profile,name:name) } label: { Label(name,systemImage:"person.circle") }
                    }
                    Text(item.summary)
                    if let cents=item.targetEUR, item.mine || model.owner {
                        LabeledContent(t("Desired earnings","Wunscherlös"),value:euros(cents))
                    }
                    if item.withdrawn { Text(t("No longer on sale","Nicht mehr im Verkauf")).font(.footnote) }
                    ForEach(item.photos,id:\.self) { photo in
                        RemoteSample(model:model,id:photo,size:260).frame(maxWidth:.infinity)
                    }
                }
                if let steps=item.steps {
                    Section(t("Steps","Schritte")) {
                        ForEach(steps.indices,id:\.self) { i in Text("\(i+1). "+steps[i]) }
                    }
                }
                if item.state=="listed",!item.hidden,(!item.withdrawn || (item.paid && item.entitled)),!item.mine {
                    access(item)
                    Section {
                        Button(t("Report listing","Angebot melden")) { decision("report",item) }
                        Button(t("Block creator","Anbieter blockieren"),role:.destructive) { decision("block",item) }
                    }
                }
                if item.mine {
                    Section {
                        Text(item.state=="pending" ? t("Awaiting review","Wartet auf Prüfung") :
                             item.withdrawn || item.hidden || item.state=="rejected" ? t("Unavailable","Nicht verfügbar") : t("Published","Veröffentlicht"))
                        if !item.withdrawn && !item.hidden {
                            Button(t("Withdraw listing","Angebot zurückziehen"),role:.destructive) { confirmWithdraw=true }
                                .confirmationDialog(t("Withdraw this listing and any pending version?","Angebot und offene Fassung zurückziehen?"),isPresented:$confirmWithdraw) {
                                    Button(t("Withdraw","Zurückziehen"),role:.destructive) { decision("withdraw",item) }
                                }
                        }
                    }
                }
                if model.owner { moderation(item) }
            } else { Text(t("Listing unavailable","Angebot nicht verfügbar")) }
        }.navigationTitle(t("Details","Details")).navigationBarTitleDisplayMode(.inline)
        .task(id:item?.product) {
            product = nil
            guard let item,item.paid,let id=item.product,id.hasPrefix("digital.hareb.lukas.skill."),model.value?.mode != "off" else { return }
            product = try? await Product.products(for:[id]).first { $0.id==id && $0.type == .nonConsumable }
        }
    }
    @ViewBuilder private func access(_ item:DeskState.Offer)->some View {
        Section {
            if item.entitled {
                if item.installed_version != edition {
                    Button(item.installed == nil ? t("Save private copy","Private Kopie speichern") : t("Update private copy","Private Kopie aktualisieren")) {
                        model.send(.market,"install",["edition":edition.uuidString])
                    }.buttonStyle(.actionWide)
                }
                if item.installed != nil {
                    Button(item.sync==true ? t("Stop automatic updates","Automatische Updates beenden") : t("Allow automatic updates","Automatische Updates erlauben")) {
                        if item.sync==true { model.send(.market,"manual",["id":item.id.uuidString]) }
                        else { confirmSync=true }
                    }.confirmationDialog(t("Approved updates replace this copy, revoke its links and disable automatic use. Continue?",
                                            "Geprüfte Updates ersetzen die Kopie, widerrufen Links und schalten automatische Nutzung aus. Fortfahren?"),isPresented:$confirmSync,titleVisibility:.visible) {
                        Button(t("Allow","Erlauben")) { model.send(.market,"sync",["id":item.id.uuidString]) }
                    }
                }
            } else if pending {
                Text(t("Waiting for Apple approval.","Wartet auf Bestätigung durch Apple."))
            } else if let product,product.id==item.product,model.value?.mode != "off",model.value?.salesOpen == true {
                Button(t("Buy once · \(product.displayPrice)","Einmal kaufen · \(product.displayPrice)")) { buy(product) }.buttonStyle(.actionWide).disabled(buying)
            } else { Text(t("Currently unavailable from Apple.","Derzeit nicht über Apple verfügbar.")) }
        }
    }
    @ViewBuilder private func moderation(_ item: DeskState.Offer)->some View {
        Section(t("Moderation","Moderation")) {
            if item.state=="pending" {
                if item.paid,let cents=item.targetEUR {
                    PricePreview(model:model,cents:cents,quote:$reviewQuote)
                    Text(t("Set the actual price point in App Store Connect before approving.",
                           "Lege die tatsächliche Preisstufe vor der Freigabe in App Store Connect fest.")).font(.footnote)
                }
                if item.paid && item.product==nil {
                    TextField("digital.hareb.lukas.skill.…",text:$sku).textInputAutocapitalization(.never).autocorrectionDisabled()
                }
                Button(t("Approve edition","Fassung freigeben")) { decision("approve",item) }
                    .disabled(item.paid && item.product==nil && !sku.hasPrefix("digital.hareb.lukas.skill."))
                Button(t("Reject edition","Fassung ablehnen"),role:.destructive) { decision("reject",item) }
            }
            if item.reports>0 { Button(t("Resolve reports","Meldungen abschließen")) { decision("clearReports",item) } }
            if !item.hidden { Button(t("Suspend listing","Angebot sperren"),role:.destructive) { decision("hide",item) } }
        }
    }
    private func decision(_ action:String,_ item:DeskState.Offer) {
        model.send(.market,action,["edition":edition.uuidString,"id":item.id.uuidString,"product":sku]) { dismiss() }
    }
    private func buy(_ product:Product) {
        guard model.current,!buying,model.value?.salesOpen == true,model.value?.mode != "off",product.type == .nonConsumable,item?.product == product.id else { return }
        buying=true
        Task {
            defer { buying=false }
            do {
                switch try await purchase(product,options:[.appAccountToken(model.account)]) {
                case .success(let result):
                    guard case .verified(let tx)=result,tx.appAccountToken==model.account,tx.productID==product.id,model.current else { throw LukasError.notLukas }
                    try await model.cloud.workspace.receipt(result.jwsRepresentation)
                    await tx.finish()
                    await model.reload()
                case .pending: pending=true
                case .userCancelled: break
                @unknown default: throw LukasError.notLukas
                }
            } catch { model.issue=t("Could not confirm purchase. Restore purchases before retrying.", "Kauf nicht bestätigt. Stelle vor einem neuen Versuch die Käufe wieder her.") }
        }
    }
}

struct CreatorPage: View {
    let model: DeskModel
    let profile: UUID
    let name: String
    var body: some View {
        List {
            ForEach((model.value?.offers ?? []).filter { $0.profile==profile && $0.state=="listed" && !$0.hidden && !$0.withdrawn },id:\.edition) { item in
                NavigationLink(item.title) { ListingDetails(model:model,edition:item.edition) }
            }
            ForEach((model.value?.flows ?? []).filter { $0.profile==profile && $0.published=="listed" }) { flow in
                NavigationLink(flow.title) { FlowPage(model:model,source:flow) }
            }
        }.navigationTitle(name)
    }
}

struct MarketDestination: View {
    @State private var model: DeskModel
    @Environment(\.dismiss) private var dismiss
    init(cloud:LukasCloud,app:AppState,user:UUID) {
        _model=State(initialValue: DeskModel(cloud,account:user,app:app))
    }
    var body: some View {
        Group {
            if model.value != nil { SkillStore(model:model) }
            else if model.issue == nil { ProgressView() }
            else { Button(t("Retry","Erneut versuchen")) { Task { await model.reload() } } }
        }
        .task { await model.reload() }
        .onChange(of:model.current) { _,active in if !active { dismiss() } }
        .disabled(model.busy)
        .alert(t("Skill marketplace","Skill-Marktplatz"),isPresented:Binding(get:{model.issue != nil}, set:{ if !$0 { if model.value==nil { dismiss() }; model.issue = nil } })) {
            Button("OK") { if model.value==nil { dismiss() }; model.issue=nil }
        } message: { Text(model.issue ?? "") }
    }
}
