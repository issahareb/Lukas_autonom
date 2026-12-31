// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation

/// The app speaks the two languages Lukas speaks. Both stand side by side in the code,
/// so a text can never be missing in one of them.
enum AppLanguage {
    static let code = Bundle.main.preferredLocalizations.first?.hasPrefix("de") == true ? "de" : "en"
    static let locale = Locale(identifier: code == "de" ? "de_DE" : "en_GB")
}

func t(_ english: String, _ german: String) -> String { AppLanguage.code == "de" ? german : english }

extension Date {
    /// "14:32" today, "Yesterday" or a date before that.
    var short: String {
        let calendar = Calendar.current
        if calendar.isDateInToday(self) { return formatted(.dateTime.hour().minute().locale(AppLanguage.locale)) }
        if calendar.isDateInYesterday(self) { return t("Yesterday", "Gestern") }
        return formatted(.dateTime.day().month(.abbreviated).locale(AppLanguage.locale))
    }
    var clock: String { formatted(.dateTime.hour().minute().locale(AppLanguage.locale)) }
    /// "Mon 4 Jan, 09:00" for what is still to come.
    var next: String { formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated).hour().minute().locale(AppLanguage.locale)) }
    var full: String { formatted(.dateTime.day().month().year().hour().minute().locale(AppLanguage.locale)) }
}
