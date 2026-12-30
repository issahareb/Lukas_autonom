// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
/*
 * What the plugin page says about each service, in plain words and in both languages. The addresses
 * and the order come from the server (lib/lukas-core/src/plugin-apps.ts), a test keeps both lists equal.
 * A prompt only fills the input field. It never runs on its own.
 */
export type PluginGroup = "office" | "media" | "design" | "web" | "money" | "team";
type Words = {
  name?: string;
  /** One sentence for the list and the top of the window. */
  text: string;
  can: string[];
  prompts: string[];
  note?: string;
};
export type PluginInfo = {
  id: string;
  name: string;
  group: PluginGroup;
  /** connect: sign-in at the vendor. built-in: part of Lukas. panel: own controls on this page. */
  kind: "connect" | "built-in" | "panel";
  de: Words;
  en: Words;
};

export const pluginCatalog: PluginInfo[] = [
  {
    id: "gmail", name: "Gmail", group: "office", kind: "connect",
    de: {
      text: "Mails finden, zusammenfassen und Antworten vorbereiten.",
      can: ["Nachrichten suchen und lesen", "Lange Verläufe zusammenfassen", "Entwürfe schreiben und nach deinem Ja senden"],
      prompts: ["Fasse meine ungelesenen Mails von heute zusammen und sag mir, was eine Antwort braucht. Sende noch nichts.", "Schreibe einen Entwurf als Antwort auf die letzte Mail von [Name]. Freundlich und kurz.", "Suche in meinen Mails die letzte Rechnung von [Firma] und nenne mir Betrag und Fälligkeit."],
    },
    en: {
      text: "Find mails, summarize them and prepare replies.",
      can: ["Search and read messages", "Summarize long threads", "Write drafts and send them after your yes"],
      prompts: ["Summarize today's unread mails and tell me which ones need a reply. Don't send anything yet.", "Write a draft reply to the latest mail from [name]. Friendly and short.", "Find the latest invoice from [company] in my mails and tell me the amount and due date."],
    },
  },
  {
    id: "calendar", name: "Google Calendar", group: "office", kind: "connect",
    de: {
      name: "Google Kalender",
      text: "Termine sehen, freie Zeiten finden und Termine eintragen.",
      can: ["Deine Woche überblicken", "Freie Zeiten vorschlagen", "Termine anlegen und verschieben, nach deinem Ja"],
      prompts: ["Welche Termine stehen diese Woche an, und was sollte ich vorbereiten?", "Finde nächste Woche drei freie Stunden am Stück für konzentrierte Arbeit.", "Trage am [Datum] um [Uhrzeit] einen Termin mit [Name] ein. Zeig ihn mir vorher."],
    },
    en: {
      text: "See appointments, find free time and add events.",
      can: ["Look over your week", "Suggest free time", "Create and move events after your yes"],
      prompts: ["Which appointments are coming up this week, and what should I prepare?", "Find three free hours in a row next week for focused work.", "Add an appointment with [name] on [date] at [time]. Show it to me first."],
    },
  },
  {
    id: "drive", name: "Google Drive", group: "office", kind: "connect",
    de: {
      text: "Dateien finden, lesen und neue Dokumente ablegen.",
      can: ["Dateien nach Inhalt suchen", "Dokumente und Tabellen lesen", "Neue Dateien anlegen, nach deinem Ja"],
      prompts: ["Suche in meinem Drive das neueste Angebot für [Kunde] und fasse es zusammen.", "Welche Dateien wurden diese Woche geändert?", "Lies die Tabelle [Name] und sag mir, was daran auffällt."],
    },
    en: {
      text: "Find files, read them and store new documents.",
      can: ["Search files by content", "Read documents and spreadsheets", "Create new files after your yes"],
      prompts: ["Find the latest offer for [client] in my Drive and summarize it.", "Which files changed this week?", "Read the spreadsheet [name] and tell me what stands out."],
    },
  },
  {
    id: "notion", name: "Notion", group: "office", kind: "connect",
    de: {
      text: "Seiten finden, Wissen nachschlagen und Notizen anlegen.",
      can: ["In allen freigegebenen Seiten suchen", "Seiten und Datenbanken lesen", "Seiten anlegen und ergänzen, nach deinem Ja"],
      prompts: ["Was steht in Notion über [Thema]? Nenne mir die passenden Seiten.", "Lege in Notion eine Seite über [Thema] an. Zeig sie mir vorher.", "Welche Aufgaben sind in Notion offen, und womit sollte ich anfangen?"],
    },
    en: {
      text: "Find pages, look things up and create notes.",
      can: ["Search all shared pages", "Read pages and databases", "Create and extend pages after your yes"],
      prompts: ["What does Notion say about [topic]? Name the matching pages.", "Create a Notion page about [topic]. Show it to me first.", "Which tasks are open in Notion, and where should I start?"],
    },
  },
  {
    id: "mail", name: "Email inbox", group: "office", kind: "built-in",
    de: {
      name: "E-Mail-Postfach",
      text: "Dein eigenes Postfach, auch ohne Google.",
      can: ["Nachrichten suchen und lesen", "Antworten vorbereiten", "Mails nach deinem Ja versenden"],
      prompts: ["Fasse meine neuen E-Mails zusammen und sag mir, was eine Antwort braucht. Sende noch nichts.", "Suche die letzte Mail von [Name] und bereite eine Antwort vor.", "Welche Mails der letzten Woche habe ich noch nicht beantwortet?"],
    },
    en: {
      text: "Your own inbox, also without Google.",
      can: ["Search and read messages", "Prepare replies", "Send mails after your yes"],
      prompts: ["Summarize my new emails and tell me what needs a reply. Don't send anything yet.", "Find the latest mail from [name] and prepare a reply.", "Which mails from last week have I not answered yet?"],
    },
  },
  {
    id: "phone", name: "Phone", group: "office", kind: "built-in",
    de: {
      name: "Telefon",
      text: "Lukas nimmt Anrufe an und ruft für dich an.",
      can: ["Anrufe annehmen und Anliegen notieren", "Für dich anrufen, nach deinem Ja", "Rückrufe planen"],
      prompts: ["Fasse die neuen Telefonanfragen zusammen und sag mir, wen ich zuerst zurückrufen sollte.", "Ruf [Name] an und frag nach einem Termin in der nächsten Woche. Zeig mir vorher, was du sagst.", "Plane für morgen um [Uhrzeit] einen Rückruf bei [Name]."],
    },
    en: {
      text: "Lukas takes calls and makes calls for you.",
      can: ["Answer calls and note what they are about", "Call someone for you after your yes", "Schedule callbacks"],
      prompts: ["Summarize the new phone inquiries and tell me who to call back first.", "Call [name] and ask for an appointment next week. Show me first what you will say.", "Schedule a callback to [name] tomorrow at [time]."],
    },
  },
  {
    id: "todoist", name: "Todoist", group: "office", kind: "connect",
    de: {
      text: "Aufgaben ansehen, anlegen und abhaken.",
      can: ["Offene und überfällige Aufgaben zeigen", "Aufgaben aus deinen Notizen anlegen", "Termine und Prioritäten ändern"],
      prompts: ["Was ist heute und morgen in Todoist fällig, und in welcher Reihenfolge gehe ich vor?", "Mach aus diesen Notizen einzelne Aufgaben in Todoist. Zeig sie mir vorher: [Notizen]", "Welche Aufgaben sind überfällig? Schlag mir neue Termine vor."],
    },
    en: {
      text: "See tasks, add them and check them off.",
      can: ["Show open and overdue tasks", "Create tasks from your notes", "Change dates and priorities"],
      prompts: ["What is due today and tomorrow in Todoist, and in which order should I go?", "Turn these notes into single tasks in Todoist. Show them to me first: [notes]", "Which tasks are overdue? Suggest new dates."],
    },
  },
  {
    id: "calendly", name: "Calendly", group: "office", kind: "connect",
    de: {
      text: "Buchungen sehen und Terminlinks verschicken.",
      can: ["Gebuchte Termine zeigen", "Freie Zeiten nachsehen", "Passende Buchungslinks heraussuchen"],
      prompts: ["Wer hat in den nächsten sieben Tagen über Calendly gebucht?", "Gib mir den passenden Buchungslink für ein Erstgespräch.", "Wann habe ich laut Calendly nächste Woche noch Zeit?"],
    },
    en: {
      text: "See bookings and share scheduling links.",
      can: ["Show booked appointments", "Check free times", "Find the right scheduling link"],
      prompts: ["Who booked through Calendly for the next seven days?", "Give me the right scheduling link for a first call.", "When am I still free next week according to Calendly?"],
    },
  },
  {
    id: "fireflies", name: "Fireflies", group: "office", kind: "connect",
    de: {
      text: "Mitschriften deiner Besprechungen durchsuchen.",
      can: ["Besprechungen finden", "Beschlüsse und Aufgaben herausziehen", "Aussagen im Wortlaut nachschlagen"],
      prompts: ["Was wurde in der letzten Besprechung beschlossen, und wer macht was?", "Was hat [Name] zum Thema [Thema] gesagt?", "Schreibe eine kurze Zusammenfassung der Besprechungen dieser Woche."],
    },
    en: {
      text: "Search the transcripts of your meetings.",
      can: ["Find meetings", "Pull out decisions and tasks", "Look up exact statements"],
      prompts: ["What was decided in the last meeting, and who does what?", "What did [name] say about [topic]?", "Write a short summary of this week's meetings."],
    },
  },
  {
    id: "granola", name: "Granola", group: "office", kind: "connect",
    de: {
      text: "Deine Besprechungsnotizen nutzen.",
      can: ["Notizen durchsuchen", "Offene Punkte sammeln", "Folgemails vorbereiten"],
      prompts: ["Welche offenen Punkte gibt es aus meinen Besprechungen dieser Woche?", "Schreibe eine Folgemail zur Besprechung mit [Name]. Sende noch nichts.", "Was haben wir zuletzt zu [Thema] besprochen?"],
    },
    en: {
      text: "Use your meeting notes.",
      can: ["Search notes", "Collect open points", "Prepare follow-up mails"],
      prompts: ["Which open points are left from this week's meetings?", "Write a follow-up mail for the meeting with [name]. Don't send anything yet.", "What did we last discuss about [topic]?"],
    },
  },
  {
    id: "canva", name: "Canva", group: "design", kind: "connect",
    de: {
      text: "Flyer, Beiträge und Präsentationen gestalten.",
      can: ["Neue Designs erstellen", "Vorhandene Designs finden", "Als PDF oder Bild ausgeben"],
      prompts: ["Erstelle in Canva einen Flyer für [Anlass]. Schlicht, viel Weißraum, eine klare Überschrift.", "Mach aus diesem Text eine Präsentation mit sechs Folien: [Text]", "Finde mein letztes Design zu [Thema] und gib es mir als PDF."],
    },
    en: {
      text: "Design flyers, posts and presentations.",
      can: ["Create new designs", "Find existing designs", "Export as PDF or image"],
      prompts: ["Create a flyer for [occasion] in Canva. Simple, lots of white space, one clear headline.", "Turn this text into a presentation with six slides: [text]", "Find my latest design about [topic] and give it to me as a PDF."],
    },
  },
  {
    id: "motion", name: "Motion-Videos", group: "media", kind: "built-in",
    de: {
      text: "Aus einer Webadresse wird ein fertiges Motion-Video.",
      can: ["Firma und Produkt auf der Webseite analysieren", "Drehbuch, Animation, Ton und Schnitt selbst machen", "Aussagen mit der Webseite abgleichen und eigene Bilder prüfen"],
      prompts: ["Mach aus [Adresse] ein Motion-Video für Reels, 30 Sekunden.", "Erstelle ein Erklärvideo im Querformat über [Produkt] von [Adresse].", "Lies [Adresse] und schlag mir drei Ideen für ein Motion-Video vor. Erstelle noch nichts."],
      note: "Skript und Animation schreiben Claude Opus ab 5.6 oder GPT Astra ab 6.3. Lukas fragt vorher per Karte und nennt das Modell unter dem Video.",
    },
    en: {
      name: "Motion videos",
      text: "Turns a web address into a finished motion video.",
      can: ["Analyse company and product on the website", "Write the script, animate, add sound and cut", "Compare statements with the website and check the pictures"],
      prompts: ["Turn [address] into a motion video for Reels, 30 seconds.", "Make a landscape explainer video about [product] from [address].", "Read [address] and suggest three ideas for a motion video. Don't create anything yet."],
      note: "Script and animation come from Claude Opus 5.6 or newer, or GPT Astra 6.3 or newer. Lukas asks on a card first and names the model below the video.",
    },
  },
  {
    id: "higgsfield", name: "Higgsfield", group: "media", kind: "connect",
    de: {
      text: "Bilder und Videos erstellen, auch im Studio.",
      can: ["Bilder aus einer Beschreibung erstellen", "Bilder in kurze Videos verwandeln", "Fertige Ergebnisse im Studio ablegen"],
      prompts: ["Erstelle ein Produktbild von [Produkt] auf hellem Hintergrund. Nenne mir vorher die Kosten.", "Ich hänge ein Bild an. Mach daraus ein kurzes Video im Hochformat und nenne mir vorher die Kosten.", "Schlag mir drei Bildideen für einen Beitrag über [Thema] vor. Erstelle noch nichts."],
      note: "Jede Erstellung kann Guthaben bei Higgsfield kosten.",
    },
    en: {
      text: "Create images and videos, also in the Studio.",
      can: ["Create images from a description", "Turn images into short videos", "Keep finished results in the Studio"],
      prompts: ["Create a product image of [product] on a light background. Tell me the cost first.", "I am attaching an image. Turn it into a short vertical video and tell me the cost first.", "Suggest three image ideas for a post about [topic]. Don't create anything yet."],
      note: "Each generation may cost credits at Higgsfield.",
    },
  },
  {
    id: "kling", name: "Kling", group: "media", kind: "connect",
    de: {
      text: "Videos aus Text und Bildern, mit Bewegung nach Vorlage.",
      can: ["Videos aus einer Beschreibung erstellen", "Ein Bild in Bewegung bringen", "Bewegungen aus einem Video auf ein Bild übertragen"],
      prompts: ["Mach aus diesem Bild mit Kling ein Video von fünf Sekunden. Nenne mir vorher die Kosten.", "Schreib mir drei Ideen für ein kurzes Video über [Thema]. Erstelle noch nichts."],
      note: "Jede Erstellung kann Guthaben bei Kling kosten. Lukas fragt dich vorher.",
    },
    en: {
      text: "Videos from text and images, with motion from a template.",
      can: ["Create videos from a description", "Bring an image to life", "Transfer motion from a video to an image"],
      prompts: ["Turn this image into a five-second video with Kling. Tell me the cost first.", "Write three ideas for a short video about [topic]. Don't create anything yet."],
      note: "Each generation may cost credits at Kling. Lukas asks you first.",
    },
  },
  {
    id: "runway", name: "Runway", group: "media", kind: "connect",
    de: {
      text: "Videos und Bilder erstellen und bearbeiten.",
      can: ["Videos aus Text oder Bildern erstellen", "Bilder erstellen und verändern"],
      prompts: ["Erstelle mit Runway einen kurzen Clip von [Szene]. Nenne mir vorher die Kosten.", "Welche Kamerabewegungen passen zu [Szene]? Erstelle noch nichts."],
      note: "Jede Erstellung kann Guthaben bei Runway kosten. Lukas fragt dich vorher.",
    },
    en: {
      text: "Create and edit videos and images.",
      can: ["Create videos from text or images", "Create and change images"],
      prompts: ["Create a short clip of [scene] with Runway. Tell me the cost first.", "Which camera moves suit [scene]? Don't create anything yet."],
      note: "Each generation may cost credits at Runway. Lukas asks you first.",
    },
  },
  {
    id: "recraft", name: "Recraft", group: "media", kind: "connect",
    de: {
      text: "Logos, Icons und Bilder im eigenen Stil, auch als Vektor.",
      can: ["Logos und Icons als Vektor erstellen", "Bilder im gleichen Stil erstellen", "Hintergründe entfernen"],
      prompts: ["Erstelle mit Recraft drei Icons für [Thema] im gleichen Stil. Nenne mir vorher die Kosten.", "Schlag mir vier Richtungen für ein Logo für [Name] vor. Erstelle noch nichts."],
      note: "Jede Erstellung kann Guthaben bei Recraft kosten. Lukas fragt dich vorher.",
    },
    en: {
      text: "Logos, icons and images in your own style, also as vectors.",
      can: ["Create logos and icons as vectors", "Create images in one style", "Remove backgrounds"],
      prompts: ["Create three icons for [topic] in one style with Recraft. Tell me the cost first.", "Suggest four directions for a logo for [name]. Don't create anything yet."],
      note: "Each generation may cost credits at Recraft. Lukas asks you first.",
    },
  },
  {
    id: "fal", name: "fal", group: "media", kind: "connect",
    de: {
      text: "Viele Bild- und Videomodelle mit einem einzigen Konto.",
      can: ["Das passende Modell für eine Idee finden", "Bilder und Videos mit verschiedenen Modellen erstellen"],
      prompts: ["Welches Modell bei fal passt zu [Idee], und was kostet es? Erstelle noch nichts.", "Erstelle [Motiv] mit zwei verschiedenen Modellen zum Vergleich. Nenne mir vorher die Kosten."],
      note: "Jede Erstellung kann Guthaben bei fal kosten. Lukas fragt dich vorher.",
    },
    en: {
      text: "Many image and video models with a single account.",
      can: ["Find the right model for an idea", "Create images and videos with different models"],
      prompts: ["Which model at fal suits [idea], and what does it cost? Don't create anything yet.", "Create [subject] with two different models to compare. Tell me the cost first."],
      note: "Each generation may cost credits at fal. Lukas asks you first.",
    },
  },
  {
    id: "miro", name: "Miro", group: "design", kind: "connect",
    de: {
      text: "Boards lesen und Ideen als Diagramm anlegen.",
      can: ["Boards zusammenfassen", "Notizen ordnen", "Diagramme anlegen, nach deinem Ja"],
      prompts: ["Fasse das Miro-Board [Name] zusammen und ordne die Ideen nach Themen.", "Lege in Miro ein Ablaufdiagramm für [Vorgang] an. Zeig mir vorher die Schritte."],
    },
    en: {
      text: "Read boards and turn ideas into diagrams.",
      can: ["Summarize boards", "Sort notes", "Create diagrams after your yes"],
      prompts: ["Summarize the Miro board [name] and group the ideas by topic.", "Create a flow chart for [process] in Miro. Show me the steps first."],
    },
  },
  {
    id: "browser", name: "Browser", group: "web", kind: "built-in",
    de: {
      text: "Lukas bedient Webseiten für dich.",
      can: ["Seiten öffnen und lesen", "Formulare ausfüllen", "Bei Anmeldung oder Code an dich übergeben"],
      prompts: ["Öffne [Adresse] und sag mir, was dort für mich wichtig ist.", "Vergleiche die Preise für [Produkt] auf drei Seiten.", "Fülle das Formular auf [Adresse] aus und zeig es mir vor dem Absenden."],
    },
    en: {
      text: "Lukas operates websites for you.",
      can: ["Open and read pages", "Fill in forms", "Hand over to you for sign-ins and codes"],
      prompts: ["Open [address] and tell me what matters for me there.", "Compare prices for [product] on three sites.", "Fill in the form at [address] and show it to me before sending."],
    },
  },
  {
    id: "wordpress", name: "WordPress", group: "web", kind: "connect",
    de: {
      text: "Beiträge schreiben und deine Website pflegen.",
      can: ["Beiträge und Seiten lesen", "Entwürfe anlegen", "Texte überarbeiten, nach deinem Ja"],
      prompts: ["Schreibe einen Blogbeitrag über [Thema] und lege ihn als Entwurf an. Veröffentliche nichts.", "Welche Beiträge sind veraltet und sollten überarbeitet werden?", "Schlage für die Seite [Name] einen besseren Titel und eine bessere Beschreibung vor."],
      note: "Gilt für Websites auf WordPress.com.",
    },
    en: {
      text: "Write posts and maintain your website.",
      can: ["Read posts and pages", "Create drafts", "Revise texts after your yes"],
      prompts: ["Write a blog post about [topic] and save it as a draft. Don't publish anything.", "Which posts are outdated and should be revised?", "Suggest a better title and description for the page [name]."],
      note: "Works for websites on WordPress.com.",
    },
  },
  {
    id: "webflow", name: "Webflow", group: "web", kind: "connect",
    de: {
      text: "Inhalte deiner Webflow-Website bearbeiten.",
      can: ["Seiten und Sammlungen lesen", "Einträge anlegen", "Texte ändern, nach deinem Ja"],
      prompts: ["Welche Seiten und Sammlungen hat meine Webflow-Website?", "Lege in der Sammlung [Name] einen neuen Eintrag als Entwurf an: [Inhalt]"],
    },
    en: {
      text: "Edit the content of your Webflow site.",
      can: ["Read pages and collections", "Create entries", "Change texts after your yes"],
      prompts: ["Which pages and collections does my Webflow site have?", "Create a new draft entry in the collection [name]: [content]"],
    },
  },
  {
    id: "wix", name: "Wix", group: "web", kind: "connect",
    de: {
      text: "Deine Wix-Website und ihre Daten verwalten.",
      can: ["Seiten, Produkte und Buchungen ansehen", "Inhalte pflegen, nach deinem Ja"],
      prompts: ["Gib mir einen Überblick über meine Wix-Website und offene Buchungen.", "Welche Produkte in meinem Wix-Shop haben keine Beschreibung?"],
    },
    en: {
      text: "Manage your Wix site and its data.",
      can: ["See pages, products and bookings", "Maintain content after your yes"],
      prompts: ["Give me an overview of my Wix site and open bookings.", "Which products in my Wix shop have no description?"],
    },
  },
  {
    id: "mailchimp", name: "Mailchimp", group: "web", kind: "connect",
    de: {
      text: "Newsletter vorbereiten und Ergebnisse auswerten.",
      can: ["Kampagnen und Öffnungsraten ansehen", "Newsletter entwerfen", "Empfängerlisten prüfen"],
      prompts: ["Wie lief mein letzter Newsletter im Vergleich zu den drei davor?", "Entwirf einen Newsletter über [Thema] und lege ihn als Entwurf an. Versende nichts."],
    },
    en: {
      text: "Prepare newsletters and evaluate results.",
      can: ["See campaigns and open rates", "Draft newsletters", "Check audiences"],
      prompts: ["How did my latest newsletter do compared to the three before?", "Draft a newsletter about [topic] and save it as a draft. Don't send anything."],
    },
  },
  {
    id: "google-ads", name: "Google Ads", group: "web", kind: "panel",
    de: {
      text: "Suchkampagnen und Tagesausgaben im Blick behalten.",
      can: ["Kampagnen von heute laden", "Klicks und Ausgaben zeigen", "Pausieren oder Budget ändern, jeweils mit Bestätigung"],
      prompts: ["Schreibe mir zehn Anzeigentexte für [Angebot] in [Ort]. Sachlich und ohne leere Versprechen.", "Welche Suchbegriffe sollte ich bei Google Ads für [Angebot] ausschließen?"],
      note: "Kampagnen lädst und änderst du hier im Fenster. Die Vorschläge helfen bei Texten und Planung.",
    },
    en: {
      text: "Keep an eye on search campaigns and daily spend.",
      can: ["Load today's campaigns", "Show clicks and spend", "Pause or change a budget, each with confirmation"],
      prompts: ["Write ten ad texts for [offer] in [place]. Factual, without empty promises.", "Which search terms should I exclude in Google Ads for [offer]?"],
      note: "You load and change campaigns here in this window. The suggestions help with texts and planning.",
    },
  },
  {
    id: "meta-ads", name: "Meta Ads", group: "web", kind: "panel",
    de: {
      text: "Kampagnen auf Facebook und Instagram im Blick behalten.",
      can: ["Kampagnen von heute laden", "Klicks und Ausgaben zeigen", "Pausieren oder Budget ändern, jeweils mit Bestätigung"],
      prompts: ["Schreibe drei Anzeigentexte für Instagram zu [Angebot]. Jeder mit einem anderen Aufhänger.", "Schlage eine einfache Kampagne für [Angebot] mit einem Budget von [Betrag] am Tag vor."],
      note: "Kampagnen lädst und änderst du hier im Fenster. Die Vorschläge helfen bei Texten und Planung.",
    },
    en: {
      text: "Keep an eye on Facebook and Instagram campaigns.",
      can: ["Load today's campaigns", "Show clicks and spend", "Pause or change a budget, each with confirmation"],
      prompts: ["Write three ad texts for Instagram about [offer]. Each with a different hook.", "Suggest a simple campaign for [offer] with a budget of [amount] a day."],
      note: "You load and change campaigns here in this window. The suggestions help with texts and planning.",
    },
  },
  {
    id: "stripe", name: "Stripe", group: "money", kind: "connect",
    de: {
      text: "Zahlungen, Kunden und Abos nachsehen.",
      can: ["Zahlungen und Rechnungen finden", "Umsatz zusammenfassen", "Zahlungslinks erstellen, nach deinem Ja"],
      prompts: ["Wie viel wurde diesen Monat über Stripe bezahlt, und welche Zahlungen sind fehlgeschlagen?", "Welche Abos wurden in den letzten 30 Tagen gekündigt?", "Bereite einen Zahlungslink über [Betrag] für [Leistung] vor. Zeig ihn mir vorher."],
    },
    en: {
      text: "Look up payments, customers and subscriptions.",
      can: ["Find payments and invoices", "Summarize revenue", "Create payment links after your yes"],
      prompts: ["How much was paid through Stripe this month, and which payments failed?", "Which subscriptions were cancelled in the last 30 days?", "Prepare a payment link over [amount] for [service]. Show it to me first."],
    },
  },
  {
    id: "paypal", name: "PayPal", group: "money", kind: "connect",
    de: {
      text: "Rechnungen und Zahlungen im Blick behalten.",
      can: ["Zahlungen nachsehen", "Offene Rechnungen zeigen", "Rechnungen vorbereiten, nach deinem Ja"],
      prompts: ["Welche PayPal-Rechnungen sind noch offen?", "Bereite eine Rechnung an [Kunde] über [Betrag] vor. Sende sie noch nicht."],
    },
    en: {
      text: "Keep an eye on invoices and payments.",
      can: ["Look up payments", "Show open invoices", "Prepare invoices after your yes"],
      prompts: ["Which PayPal invoices are still open?", "Prepare an invoice to [client] over [amount]. Don't send it yet."],
    },
  },
  {
    id: "atlassian", name: "Jira and Confluence", group: "team", kind: "connect",
    de: {
      name: "Jira und Confluence",
      text: "Vorgänge verfolgen und Wissen im Team finden.",
      can: ["Vorgänge suchen und zusammenfassen", "Confluence-Seiten lesen", "Vorgänge anlegen, nach deinem Ja"],
      prompts: ["Welche Jira-Vorgänge sind mir zugewiesen, und was ist am dringendsten?", "Lege aus dieser Fehlerbeschreibung einen Vorgang an. Zeig ihn mir vorher: [Beschreibung]", "Was steht in Confluence über [Thema]?"],
    },
    en: {
      text: "Follow issues and find team knowledge.",
      can: ["Search and summarize issues", "Read Confluence pages", "Create issues after your yes"],
      prompts: ["Which Jira issues are assigned to me, and what is most urgent?", "Create an issue from this bug description. Show it to me first: [description]", "What does Confluence say about [topic]?"],
    },
  },
  {
    id: "linear", name: "Linear", group: "team", kind: "connect",
    de: {
      text: "Aufgaben und Fortschritt im Produktteam.",
      can: ["Offene Aufgaben zeigen", "Fortschritt zusammenfassen", "Aufgaben anlegen, nach deinem Ja"],
      prompts: ["Was ist in Linear offen, und womit sollte ich anfangen?", "Fasse den aktuellen Zyklus zusammen: fertig, offen, blockiert."],
    },
    en: {
      text: "Tasks and progress of the product team.",
      can: ["Show open tasks", "Summarize progress", "Create tasks after your yes"],
      prompts: ["What is open in Linear, and where should I start?", "Summarize the current cycle: done, open, blocked."],
    },
  },
  {
    id: "clickup", name: "ClickUp", group: "team", kind: "connect",
    de: {
      text: "Aufgaben und Projekte an einem Ort.",
      can: ["Aufgaben suchen", "Projektstand zusammenfassen", "Aufgaben anlegen, nach deinem Ja"],
      prompts: ["Wie steht es um das Projekt [Name] in ClickUp? Was ist überfällig?", "Lege für [Vorhaben] die passenden Aufgaben in ClickUp an. Zeig sie mir vorher."],
    },
    en: {
      text: "Tasks and projects in one place.",
      can: ["Search tasks", "Summarize project status", "Create tasks after your yes"],
      prompts: ["How is the project [name] in ClickUp doing? What is overdue?", "Create the right tasks for [plan] in ClickUp. Show them to me first."],
    },
  },
  {
    id: "monday", name: "monday.com", group: "team", kind: "connect",
    de: {
      text: "Boards lesen und Einträge pflegen.",
      can: ["Boards zusammenfassen", "Einträge suchen", "Status ändern, nach deinem Ja"],
      prompts: ["Fasse das Board [Name] zusammen: Was ist fertig, was hängt?", "Welche Einträge sind diese Woche fällig?"],
    },
    en: {
      text: "Read boards and maintain items.",
      can: ["Summarize boards", "Search items", "Change a status after your yes"],
      prompts: ["Summarize the board [name]: what is done, what is stuck?", "Which items are due this week?"],
    },
  },
  {
    id: "airtable", name: "Airtable", group: "team", kind: "connect",
    de: {
      text: "Tabellen durchsuchen und Einträge pflegen.",
      can: ["Einträge finden und filtern", "Daten auswerten", "Einträge anlegen, nach deinem Ja"],
      prompts: ["Welche Einträge in der Tabelle [Name] sind noch offen?", "Werte die Tabelle [Name] aus und nenne mir die drei wichtigsten Zahlen."],
    },
    en: {
      text: "Search tables and maintain records.",
      can: ["Find and filter records", "Evaluate data", "Create records after your yes"],
      prompts: ["Which records in the table [name] are still open?", "Evaluate the table [name] and give me the three most important numbers."],
    },
  },
  {
    id: "github", name: "GitHub", group: "team", kind: "built-in",
    de: {
      text: "Code lesen und Änderungen vorschlagen.",
      can: ["Repositories und Dateien lesen", "Offene Pull Requests prüfen", "Änderungen als Vorschlag anlegen, nach deinem Ja"],
      prompts: ["Was hat sich in meinen Repositories diese Woche getan?", "Schau dir die offenen Pull Requests in [Repository] an. Was blockiert sie?", "Finde in [Repository] die Stelle, an der [Funktion] passiert, und erkläre sie mir."],
    },
    en: {
      text: "Read code and propose changes.",
      can: ["Read repositories and files", "Review open pull requests", "Create changes as a proposal after your yes"],
      prompts: ["What happened in my repositories this week?", "Look at the open pull requests in [repository]. What blocks them?", "Find the place in [repository] where [function] happens and explain it to me."],
    },
  },
  {
    id: "zapier", name: "Zapier", group: "team", kind: "connect",
    de: {
      text: "Brücke zu Tausenden weiteren Apps.",
      can: ["Aktionen nutzen, die du bei Zapier freigibst", "Dienste erreichen, die hier fehlen, zum Beispiel Slack oder HubSpot"],
      prompts: ["Welche Aktionen kann ich über Zapier mit dir nutzen?", "Schicke über Zapier eine Nachricht an [Kanal]: [Text]. Zeig sie mir vorher."],
      note: "Welche Apps dazugehören, legst du bei Zapier fest. Das Kontingent deines Tarifs gilt.",
    },
    en: {
      text: "A bridge to thousands of other apps.",
      can: ["Use the actions you enable at Zapier", "Reach services missing here, for example Slack or HubSpot"],
      prompts: ["Which actions can I use with you through Zapier?", "Send a message to [channel] through Zapier: [text]. Show it to me first."],
      note: "You choose the apps at Zapier. The quota of your plan applies.",
    },
  },
  {
    id: "make", name: "Make", group: "team", kind: "connect",
    de: {
      text: "Deine Make-Abläufe starten und prüfen.",
      can: ["Szenarien ansehen", "Freigegebene Szenarien starten, nach deinem Ja"],
      prompts: ["Welche Szenarien habe ich bei Make, und welche sind zuletzt fehlgeschlagen?", "Starte das Szenario [Name] und sag mir, was dabei herauskam."],
    },
    en: {
      text: "Start and check your Make scenarios.",
      can: ["See scenarios", "Start enabled scenarios after your yes"],
      prompts: ["Which scenarios do I have at Make, and which failed last?", "Start the scenario [name] and tell me the result."],
    },
  },
  {
    id: "supabase", name: "Supabase", group: "team", kind: "connect",
    de: {
      text: "Datenbank und Projekt ansehen.",
      can: ["Tabellen und Aufbau lesen", "Fehler in Protokollen finden", "Änderungen vorschlagen"],
      prompts: ["Erkläre mir den Aufbau meiner Supabase-Datenbank in einfachen Worten.", "Gibt es in den Protokollen von heute Fehler? Was ist die Ursache?"],
    },
    en: {
      text: "Look into your database and project.",
      can: ["Read tables and structure", "Find errors in logs", "Propose changes"],
      prompts: ["Explain the structure of my Supabase database in simple words.", "Are there errors in today's logs? What causes them?"],
    },
  },
  {
    id: "sentry", name: "Sentry", group: "team", kind: "connect",
    de: {
      text: "Fehler in deiner App verstehen.",
      can: ["Neue Fehler zeigen", "Ursachen eingrenzen", "Häufigkeit vergleichen"],
      prompts: ["Welche neuen Fehler gibt es seit gestern in Sentry, und welcher betrifft die meisten Nutzer?", "Erkläre mir den häufigsten Fehler dieser Woche und schlage eine Lösung vor."],
    },
    en: {
      text: "Understand errors in your app.",
      can: ["Show new errors", "Narrow down causes", "Compare frequency"],
      prompts: ["Which new errors appeared in Sentry since yesterday, and which one affects the most users?", "Explain this week's most frequent error and suggest a fix."],
    },
  },
];

/** Services that make pictures and videos. The Studio asks for one of them. */
export const mediaPlugins = pluginCatalog.filter(info => info.group === "media" && info.kind === "connect");
