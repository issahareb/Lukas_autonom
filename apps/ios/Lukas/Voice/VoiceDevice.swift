// SPDX-FileCopyrightText: 2027 Issa Hareb
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import SwiftUI

struct VoicePreferences: View {
    @Environment(AppState.self) private var app
    var body: some View {
        @Bindable var app = app
        Form {
            Section {
                Toggle(t("Continue when switching apps","Beim App-Wechsel weiterreden"),isOn:$app.backgroundVoice)
                    .disabled(app.locksWithFaceID).accessibilityIdentifier("voice-background")
            } footer: {
                if app.locksWithFaceID {
                    Text(t("App lock ends the conversation when you leave.","Die App-Sperre beendet das Gespräch beim Wechsel."))
                } else {
                    Text(t("After you start a spoken chat, the microphone and playback can stay active for up to five minutes per switch, including screen lock. Nearby people may be heard. Say Stop while listening or use Pause in Control Center. This does not share the screen.",
                           "Nach Gesprächsstart bleiben Mikrofon und Wiedergabe je Wechsel bis zu fünf Minuten aktiv, auch bei gesperrtem Bildschirm. Andere Personen können mitgehört werden. Sage beim Zuhören „Stopp“ oder tippe im Kontrollzentrum auf Pause. Der Bildschirm wird dabei nicht geteilt."))
                }
            }
            if !app.isHosted {
                Text(t("With this option the voice button uses on-device transcription, your current chat and iPhone playback. Turn it off to use direct live audio again.",
                       "Mit dieser Option nutzt die Sprachtaste die lokale Spracherkennung, den aktuellen Chat und die iPhone-Stimme. Schalte sie für direktes Live-Audio wieder aus."))
            }
        }.navigationTitle(t("Voice chat","Sprachchat"))
    }
}

/// Device-only. Values come from the live session, never from assistant text,
/// a web page, a server tool argument, a screen capture or history.
@MainActor @Observable
final class VoiceDevice {
    enum Field: CaseIterable {
        case background, lock, confirmation, notifications, weather, colour, depth, model, open
        var title:String {
            switch self {
            case .background:t("Background voice","Hintergrundgespräch")
            case .lock:t("App lock","App-Sperre")
            case .confirmation:t("Sensitive confirmations","Sensible Bestätigungen")
            case .notifications:t("Notifications","Benachrichtigungen")
            case .weather:t("Weather on Home","Wetter auf der Startseite")
            case .colour:t("Accent colour","Akzentfarbe")
            case .depth:t("Thinking depth","Denktiefe")
            case .model:t("Model","Modell")
            case .open:t("Open app","App öffnen")
            }
        }
        @MainActor func value(_ app: AppState)->String {
            func flag(_ b:Bool)->String { b ? "on" : "off" }
            switch self {
            case .background:return flag(app.backgroundVoice)
            case .lock:return flag(app.locksWithFaceID)
            case .confirmation:return flag(app.confirmsWithFaceID)
            case .notifications:return flag(app.reminds)
            case .weather:return flag(app.homeWeather.enabled)
            case .colour:return Accent.text(app.colour)
            case .model:return app.choice.model ?? "auto"
            case .depth:return app.choice.depth?.rawValue ?? "auto"
            case .open:return "L.U.K.A.S."
            }
        }
    }
    struct Review:Identifiable {
        let id=UUID()
        let field:Field
        let old, new:String
        let account:UUID?
        let chat:ObjectIdentifier
        let expires:ContinuousClock.Instant
        let choice:ModelChoice?
        let originalChoice:ModelChoice
    }
    private(set) var review:Review?
    private(set) var deciding=false
    private(set) var checking:String?
    private(set) var response:String?
    private var generation=UUID()
    private static let apps=["github":"https://github.com/","maps":"https://maps.apple.com/",
                             "karten":"https://maps.apple.com/","whatsapp":"whatsapp://","telegram":"tg://",
                             "spotify":"spotify://"]
    static func label(_ value:String)->String {
        switch value {
        case "on":t("On","Ein")
        case "off":t("Off","Aus")
        default:value
        }
    }
    private var active:Bool { UIApplication.shared.applicationState == .active }
    private func valid(_ app:AppState,_ item:Review)->Bool {
        active && !app.isLocked && !app.isSignedOut && !app.isDemo && !app.isConnecting &&
        app.account?.id == item.account && app.chat.map { ObjectIdentifier($0) } == item.chat &&
        app.service != nil && app.newProviders.isEmpty && item.expires > .now &&
        (item.choice == nil || app.choice == item.originalChoice) &&
        (item.field != .notifications || !app.isHosted || app.account?.isFree == false || app.reminds || app.offer?.push == true) &&
        item.old == item.field.value(app) && (item.field != .background || !app.locksWithFaceID)
    }
    func reset() { generation=UUID(); review=nil; deciding=false; response=nil; checking=nil }
    func refuse(_ id:UUID) {
        guard review?.id==id,!deciding else { return }
        review=nil
        response=t("Nothing changed.","Nichts geändert.")
    }
    func expire() {
        if let item=review, item.expires <= .now { refuse(item.id) }
    }
    func confirm(_ id:UUID,app:AppState) async {
        guard let item=review,item.id==id,!deciding else { return }
        let ticket=generation
        deciding=true
        defer { if generation==ticket { deciding=false; review=nil } }
        let on=item.new=="on"
        guard valid(app,item) else { response=t("Request expired.","Anfrage abgelaufen."); return }
        if item.field == .lock || item.field == .confirmation || item.field == .background && on {
            guard await AppState.isOwner(item.field.title) else {
                if ticket==generation { response=t("Nothing changed.","Nichts geändert.") }
                return
            }
        }
        if item.field == .notifications && on {
            guard await Reminders.allow() else {
                if ticket==generation { response=t("iOS did not allow notifications.","iOS hat Mitteilungen nicht erlaubt.") }
                return
            }
        }
        // System permission sheets may dismiss just before the scene becomes active.
        for _ in 0..<12 where UIApplication.shared.applicationState == .inactive {
            guard generation==ticket else { return }
            do { try await Task.sleep(for:.milliseconds(75)) } catch { return }
        }
        guard !Task.isCancelled, generation==ticket, review?.id==id,valid(app,item) else {
            if generation==ticket { response=t("Request expired.","Anfrage abgelaufen.") }
            return
        }
        switch item.field {
        case .background: app.backgroundVoice=on
        case .lock: app.locksWithFaceID=on
        case .confirmation: app.confirmsWithFaceID=on
        case .notifications:
            app.reminds=on
            if on { Reminders.plan(); Push.begin() }
            else { app.ringsAtOnce=false; Reminders.cancel(); Push.end() }
        case .weather: app.homeWeather.setEnabled(on)
        case .colour:
            guard let colour=Accent.hex(item.new) else { return }
            app.choose(colour:colour)
        case .model,.depth:
            guard let choice=item.choice, app.choosesModel else { return }
            app.choice=choice
        case .open:
            guard let route=Self.apps[item.new],let url=URL(string:route) else { return }
            let opened=await UIApplication.shared.open(url)
            if generation==ticket { response=opened ? t("Opened the link.","Link geöffnet.") : t("Could not open that app.","App konnte nicht geöffnet werden.") }
            return
        }
        response=item.field.value(app)==item.new
          ? item.field.title+" · "+Self.label(item.new)
          : t("Change not confirmed.","Änderung nicht bestätigt.")
    }

    /// Only call with a new utterance from the microphone. No spoken yes
    /// or model output ever reaches confirm().
    func hear(_ raw:String,app:AppState,chat:ChatModel) async -> String? {
        guard !app.isDemo, !app.isLocked, !app.isSignedOut, app.chat===chat,
              !deciding, review==nil else { return nil }
        let token=generation, account=app.account?.id
        let q=" "+raw.lowercased().components(separatedBy:CharacterSet.alphanumerics.inverted)
            .filter { !$0.isEmpty }.joined(separator:" ")+" "
        func has(_ terms:String...)->Bool { terms.contains { q.contains(" "+$0+" ") } }
        let foreground=t("Return to Lukas for this request.","Öffne dafür bitte wieder Lukas.")
        let missing=t("No verified sign-in email is available for this session.","Für diese Sitzung ist keine bestätigte Anmelde-E-Mail verfügbar.")
        if has("repository","repositories","repo","repos","github","git hub","pull request","pull requests","pr","prs",
               "recherchiere","recherchier","website","webseite","research","search","google") &&
           !(has("öffne","starte","open","geh auf","geh mal auf") && (q.hasSuffix(" github ") || q.hasSuffix(" github bitte ")) && !has("repo","repository","pr","prs","pull","prüfe","prüf")) { return nil }
        if has("email","e mail","mailadresse","anmeldeadresse","emailadresse","mail adresse","e mail adresse")
            && has("angemeldet","eingeloggt","eingelogged","eingelogt","login","anmeldung","signed in","logged in","account","konto","meine","my")
            && !has("schick","sende","send","schreib","postfach","inbox","suche","lies","search","letzte","ungelesene") {
            guard active else { return foreground }
            checking=t("Checking current account","Aktuelles Konto wird abgerufen")
            defer { if token==generation { checking=nil } }
            guard app.isHosted,let account,await app.refreshAccount(),
                  generation==token,app.chat===chat,active,!app.isLocked,!app.isSignedOut,
                  let a=app.account,a.id==account,!a.isLoose,a.guest==nil,!a.email.isEmpty else { return missing }
            return t("The email for your current account is ","Die E-Mail deines aktuellen Kontos ist ")+a.email
        }
        if has("welche einstellungen","was kannst du einstellen","welche einstellung","which settings","what settings") {
            guard active else { return foreground }
            let options=Field.allCases.filter { field in
                switch field {
                case .open:return false
                case .depth,.model:return app.choosesModel
                case .confirmation:return !app.isHosted
                case .notifications:return !app.isHosted || app.account?.isFree == false || app.reminds || app.offer?.push == true
                case .background:return !app.locksWithFaceID
                default:return true
                }
            }
            return t("With your approval I can change ","Mit deiner Freigabe kann ich Folgendes ändern. ")+options.map { $0.title }.joined(separator:", ")
        }
        if has("welches konto","welchem konto","wie bin ich angemeldet","meine anmeldemethode","mein kontoname","which account","how am i signed in") {
            guard active else { return foreground }
            guard app.isHosted,let a=app.account,!a.isLoose,a.guest==nil else { return missing }
            return ([a.name]+a.signIn).filter { !$0.isEmpty }.joined(separator:", ")
        }
        if has("mein tarif","welchen tarif","mein abo","my plan","my subscription","welches abo") && !has("wechsel","ändere","change","kündige") {
            guard active else { return foreground }
            return app.account?.title ?? t("This session uses your personal server.","Diese Sitzung nutzt deinen eigenen Server.")
        }
        if has("speicherplatz","my storage","freie speicher","wie viel speicher"),let storage=app.account?.storage {
            guard active else { return foreground }
            return ByteCountFormatter.string(fromByteCount:Int64(storage.used),countStyle:.file)+t(" of "," von ")+ByteCountFormatter.string(fromByteCount:Int64(storage.total),countStyle:.file)
        }
        if has("welche version","app version","appversion","welcher build","which build") && !has("github","pull request") {
            let bundle=Bundle.main
            return (bundle.object(forInfoDictionaryKey:"CFBundleShortVersionString") as? String ?? "")+" · Build "+(bundle.object(forInfoDictionaryKey:"CFBundleVersion") as? String ?? "")
        }
        if has("welcher chat","welchen chat","current chat","welchem chat") {
            guard active else { return foreground }
            return chat.title.isEmpty ? t("New conversation","Neuer Chat") : chat.title
        }
        if has("was ist verbunden","welche verbindungen","welche anbieter","connected providers","welche plugins") {
            guard active else { return foreground }
            let names=app.providers.map(\.name)+(app.account?.mailbox != nil ? [t("Mailbox","Postfach")] : [])
            return names.isEmpty ? t("No connections shown.","Keine Verbindungen angezeigt.") : names.joined(separator:", ")
        }

        let change=has("einschalten","anschalten","ausschalten","abschalten","ändere","ändern","stelle","stell","stellen","schalte","schalt","schalten","aktiviere","aktivieren","deaktiviere","deaktivieren","mach","mache","setz","setze","set","enable","disable","turn","change","wechsel","wechsle")
        var field:Field?
        var next:String?
        var choice:ModelChoice?
        if has("öffne","starte","open","geh auf","geh mal auf"),
           let target=Self.apps.keys.first(where:{ q.hasSuffix(" "+$0+" ") || q.hasSuffix(" "+$0+" bitte ") }),
           !has("repo","repository","prüfe","prüf","pull","pr","prs","recherchiere") {
            field = .open; next=target
        } else if has("hintergrundgespräch","hintergrundgespräche","hintergrundmodus","hintergrundton","app wechsel","background voice","background audio","background mode") || (has("hintergrund") && has("sprachchat","mikrofon","voice","sprachmodus","weiterreden","sprechen","gespräch","weiterlaufen","sprach chat","sprachfunktion")) {
            field = .background
        } else if has("face id","faceid","app sperre","app lock") {
            field=has("freigaben","bestätigungen","sensible","sensitive") ? .confirmation : .lock
        } else if has("benachrichtigungen","mitteilungen","push nachrichten","notifications") { field = .notifications }
        else if has("wetter widget","wetteranzeige","weather widget","wetter auf der startseite") { field = .weather }
        else if has("akzentfarbe","akzent","accent","deine farbe","app farbe","farbe von lukas") {
            field = .colour
            let colours:[String:UInt32]=["lime":Accent.limeHex,"limette":Accent.limeHex,"eisblau":Accent.iceHex,"ice blue":Accent.iceHex,"blau":0x3788FF,"blue":0x3788FF,"rot":0xFF4646,"red":0xFF4646,"grün":0x36C989,"green":0x36C989,"lila":0xA575FF,"violett":0xA575FF,"purple":0xA575FF,"orange":0xFF9933,"rosa":0xFF80B0,"pink":0xFF80B0]
            let coloursFound=Set(colours.compactMap { has($0.key) ? $0.value : nil })
            if change && coloursFound.count==1,let value=coloursFound.first { next=Accent.text(value) }
        } else if has("denktiefe","thinking depth","denkaufwand") { field = .depth }
        else if has("modell","model","ki modell") && has("dein","dein aktuelles","welches","welchem","current","which","nutzt","stelle","stell","wechsel","wechsle","set","change") { field = .model }
        guard let field else {
            if change && has("in den einstellungen","lukas einstellungen","deine einstellungen","deinen einstellungen","in settings","your settings") {
                return t("No matching voice control. Ask which settings I can change.","Dafür habe ich keine passende Sprachsteuerung. Frag mich, welche Einstellungen ich ändern kann.")
            }
            return nil
        }
        guard active else { return foreground }
        if field == .notifications && app.isHosted && app.account?.isFree != false && !app.reminds && app.offer?.push != true {
            return t("Notifications aren't available for this account.","Mitteilungen sind für dieses Konto nicht verfügbar.")
        }
        if field == .background && app.locksWithFaceID { return t("App lock stops background conversations.","Die App-Sperre beendet Hintergrundgespräche.") }
        if field == .confirmation && app.isHosted { return t("That option belongs to Personal.","Diese Einstellung gehört zu Personal.") }
        if field == .depth || field == .model {
            guard app.choosesModel else { return t("Cloud selects the model for your plan.","Cloud wählt das Modell passend zu deinem Tarif.") }
            if change {
                checking=t("Reading available models","Verfügbare Modelle werden abgerufen")
                defer { if token==generation { checking=nil } }
                guard let models=try? await chat.service.models(),generation==token,app.chat===chat else {
                    return t("Models unavailable.","Modelle nicht verfügbar.")
                }
                if field == .depth {
                    let depths=models.depths(for:app.choice.model)
                    if has("auto","automatisch","automatic") { next="auto" }
                    else { next=depths.sorted { $0.name.count > $1.name.count }.first(where:{ has($0.name.lowercased(),$0.rawValue) })?.rawValue }
                    if let next { choice=ModelChoice(model:app.choice.model,depth:ThinkingDepth(rawValue:next)) }
                } else {
                    let found=models.flatMap(\.models).filter { model in
                        let name=model.name.lowercased().components(separatedBy:CharacterSet.alphanumerics.inverted)
                            .filter { !$0.isEmpty }.joined(separator:" ")
                        return !name.isEmpty && has(name)
                    }
                    if has("auto","automatisch","automatic") { next="auto"; choice=models.choosing(nil,in:app.choice) }
                    else if found.count==1,let selected=found.first { next=selected.id; choice=models.choosing(selected.id,in:app.choice) }
                }
            }
        }
        let old=field.value(app)
        if let choice,field == .model,choice.depth != app.choice.depth {
            return t("Choose a compatible thinking depth first.","Wähle zuerst eine passende Denktiefe.")
        }
        if !change && field != .open { return field.title+" · "+Self.label(old) }
        if [.background,.notifications,.weather,.lock,.confirmation].contains(field) {
            let on=has("ein","an","aktivieren","aktiviere","on","enable","einschalten","anschalten")
            let off=has("aus","ab","deaktivieren","deaktiviere","off","disable","ausschalten","abschalten")
            if on != off { next=on ? "on" : "off" }
        }
        guard let next,!has("nicht","niemals","never","don t","not") else {
            return t("Which value should I propose? Nothing changed.","Welchen Wert soll ich vorschlagen? Es wurde nichts geändert.")
        }
        guard next != old else { return field.title+" · "+Self.label(old) }
        guard !Task.isCancelled,generation==token,app.chat===chat,account==app.account?.id,active,!app.isLocked else { return foreground }
        response=nil
        review=Review(field:field,old:old,new:next,account:account,chat:ObjectIdentifier(chat),
                      expires:.now + .seconds(90),choice:choice,originalChoice:app.choice)
        return t("Please review the card on your iPhone.","Bitte prüfe die Freigabekarte auf deinem iPhone.")
    }
}

struct VoiceReviewCard: View {
    let device:VoiceDevice
    @Environment(AppState.self) private var app
    var body:some View {
        if let item=device.review {
            VStack(alignment:.leading,spacing:10) {
                Label(item.field.title,systemImage:"lock.shield").font(.headline)
                LabeledContent(t("Current","Aktuell"),value:VoiceDevice.label(item.old))
                LabeledContent(t("Requested","Gewünscht"),value:VoiceDevice.label(item.new))
                if item.field == .background && item.new=="on" {
                    Text(t("The microphone can stay active for five minutes after switching apps or locking the screen.",
                           "Das Mikrofon kann nach dem Wechsel oder Sperren fünf Minuten aktiv bleiben.")).font(.footnote)
                }
                HStack {
                    Button(t("Decline","Ablehnen")) { device.refuse(item.id) }.buttonStyle(.bordered)
                    Button(t("Approve once","Einmal freigeben")) {
                        Task { await device.confirm(item.id,app:app) }
                    }.buttonStyle(.borderedProminent)
                }.disabled(device.deciding)
            }.padding().background(.thinMaterial,in:RoundedRectangle(cornerRadius:18))
            .accessibilityIdentifier("voice-setting-approval")
            .task(id:item.id) {
                do { try await Task.sleep(until:item.expires,clock:.continuous) } catch { return }
                device.expire()
            }
        }
    }
}
