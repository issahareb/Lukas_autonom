// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: Apache-2.0
const weekdays = [
    ["Sunday", "Sonntag"], ["Monday", "Montag"], ["Tuesday", "Dienstag"],
    ["Wednesday", "Mittwoch"], ["Thursday", "Donnerstag"], ["Friday", "Freitag"],
    ["Saturday", "Samstag"],
];
const relative = /\b(?:today|yesterday|tomorrow|next|last|this|heute|gestern|morgen|übermorgen|vorgestern|nächst\w*|letzt\w*|dies\w*)\b/iu;
const days = /\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonntag)\b/iu;
const units = /\b(?:week|month|day|year|woche|monat|tag|jahr)\b/iu;
const short = /\b(?:today|yesterday|tomorrow|heute|gestern|morgen|übermorgen|vorgestern)\b/iu;
/** Calendar facts only. Never copy user text into a privileged message.
 * Advance civil dates, not instants: a local day may have 23 or 25 hours. */
export function calendarContext(request, now = new Date(), zone) {
    if (!days.test(request) && !short.test(request) && !(relative.test(request) && units.test(request)))
        return "";
    const clock = new Intl.DateTimeFormat("en-US", {
        timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
    });
    const date = Object.fromEntries(clock.formatToParts(now).map(p => [p.type, p.value]));
    const civil = new Date(Date.UTC(Number(date.year), Number(date.month) - 1, Number(date.day)));
    const iso = () => civil.toISOString().slice(0, 10);
    const lines = ["Calendar (" + clock.resolvedOptions().timeZone + ")",
        "Today " + iso() + " " + weekdays[civil.getUTCDay()].join("/")];
    for (const [index, names] of weekdays.entries()) {
        if (!names.some(name => new RegExp("\\b" + name + "\\b", "i").test(request)))
            continue;
        const ahead = (index - civil.getUTCDay() + 7) % 7 || 7;
        const next = new Date(civil);
        next.setUTCDate(next.getUTCDate() + ahead);
        const prior = new Date(civil);
        prior.setUTCDate(prior.getUTCDate() - (7 - ahead || 7));
        lines.push(names.join("/") + " previous " + prior.toISOString().slice(0, 10) +
            ", next " + next.toISOString().slice(0, 10));
    }
    for (const [delta, label] of [[-2, "Two days ago"], [-1, "Yesterday"], [1, "Tomorrow"], [2, "Day after tomorrow"]]) {
        if (!short.test(request))
            break;
        const day = new Date(civil);
        day.setUTCDate(day.getUTCDate() + delta);
        lines.push(label + " " + day.toISOString().slice(0, 10));
    }
    return "\n" + lines.join("\n");
}
