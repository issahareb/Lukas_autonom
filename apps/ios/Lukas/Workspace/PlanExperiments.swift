// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import LukasKit
import StoreKit
import SwiftUI

struct PlanArithmetic: View {
    let item: Shop.Item
    let monthly: Shop.Item?
    let yearly: Bool
    let recommend: Bool
    var body: some View {
        if recommend { Label(t("Suggested for a first upgrade","Empfehlung für den Einstieg"),systemImage:"star").font(.caption.bold()) }
        if let product = item.product, product.price > 0 {
            let average = yearly ? product.price / 365 : product.price * 12 / 365
            Text(t("Approx. \(average.formatted(product.priceFormatStyle)) per day on average",
                   "Im Schnitt ca. \(average.formatted(product.priceFormatStyle)) am Tag")).font(.caption)
            if yearly, let other = monthly?.product, other.priceFormatStyle.currencyCode == product.priceFormatStyle.currencyCode,
               other.price * 12 > product.price {
                let difference = (other.price * 12 - product.price).formatted(product.priceFormatStyle)
                Text(t("Save \(difference) compared with 12 monthly payments", "\(difference) weniger als zwölf Monatszahlungen")).font(.caption)
            }
        }
    }
}

struct PlanEmphasis: View {
    let info: DeskStart
    var body: some View {
        if info.trial?.arm == "personal" {
            switch info.settings.focus {
            case "code": Label(t("Compare computer access for your coding projects.", "Vergleiche den Rechnerzugang für deine Programmierprojekte."),systemImage:"chevron.left.forwardslash.chevron.right")
            case "video": Label(t("Compare upload and storage limits for your media.", "Vergleiche Datei- und Speichergrenzen für deine Medien."),systemImage:"film")
            case "organize": Label(t("Compare the number of scheduled tasks.", "Vergleiche die Anzahl geplanter Aufgaben."),systemImage:"calendar")
            case "analysis": Label(t("Compare web searches for your research.", "Vergleiche Websuchen für deine Recherchen."),systemImage:"books.vertical")
            default: recap
            }
        } else if info.trial?.arm == "recap" {
            recap
            Text(t("Compare lower tiers here. You can manage renewal with Apple.", "Vergleiche hier günstigere Tarife. Die Verlängerung verwaltest du bei Apple.")).font(.footnote)
        }
    }
    private var recap: some View {
        Text(t("Last 30 days · \(info.answers) answers, \(info.verified) rated positively",
               "Letzte 30 Tage · \(info.answers) Antworten, \(info.verified) positiv bewertet")).font(.subheadline)
    }
}
