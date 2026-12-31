// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import SwiftUI
import WidgetKit

private struct StatusEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetStatus?
}

private struct StatusProvider: TimelineProvider {
    func placeholder(in context: Context) -> StatusEntry {
        StatusEntry(date: .now, snapshot: nil)
    }

    func getSnapshot(in context: Context, completion: @escaping (StatusEntry) -> Void) {
        let now = Date()
        completion(StatusEntry(date: now, snapshot: context.isPreview ? nil : .latest(at: now)))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<StatusEntry>) -> Void) {
        let now = Date()
        let current = WidgetStatus.latest(at: now)
        var entries = [StatusEntry(date: now, snapshot: current)]
        // Retire stale counts even if iOS delays the next refresh.
        if let current { entries.append(StatusEntry(date: current.expiry, snapshot: nil)) }
        completion(Timeline(entries: entries, policy: .never))
    }
}

private func labelText(_ english: String, _ german: String) -> String {
    Locale.current.language.languageCode?.identifier == "de" ? german : english
}

private struct StatusView: View {
    @Environment(\.widgetFamily) private var family
    let entry: StatusEntry
    private var data: WidgetStatus.Counts? { entry.snapshot?.counts }
    private let chat = URL(string: "lukas://chat")!
    private let inbox = URL(string: "lukas://inbox")!
    private var target: URL {
        guard let data else { return chat }
        return data.approvals + data.updates > 0 ? inbox : chat
    }
    private var icon: String {
        if let data, data.approvals > 0 { return "hand.raised.fill" }
        if data?.working == true { return "waveform" }
        return "bubble.left.and.bubble.right.fill"
    }
    private var headline: String {
        guard let data else { return labelText("Open chat", "Chat öffnen") }
        if data.approvals > 0 { return "\(data.approvals) " + labelText("pending", "offen") }
        if data.working { return labelText("Working", "In Arbeit") }
        if data.updates + data.unread > 0 { return "\(data.updates + data.unread) " + labelText("new", "neu") }
        return labelText("Up to date", "Alles gelesen")
    }

    var body: some View {
        Group {
            switch family {
            case .accessoryInline:
                Label("LUKAS · " + headline, systemImage: icon)
            case .accessoryCircular:
                ZStack {
                    AccessoryWidgetBackground()
                    Image(systemName: icon).accessibilityLabel("LUKAS · " + headline)
                }
            case .accessoryRectangular:
                VStack(alignment: .leading) {
                    Text("LUKAS").font(.caption.bold())
                    Label(headline, systemImage: icon).font(.headline)
                }
            default:
                HStack(spacing: 16) {
                    VStack(alignment: .leading, spacing: 6) {
                        Label("LUKAS", systemImage: icon).font(.caption.bold()).widgetAccentable()
                        Spacer(minLength: 0)
                        Text(headline).font(.title3.bold())
                        if let data, let snapshot = entry.snapshot {
                            Text("\(data.unread) " + labelText("unread chats", "ungelesene Chats"))
                                .font(.caption)
                            Text(snapshot.updated, style: .time).font(.caption2).foregroundStyle(.secondary)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    if family == .systemMedium {
                        VStack(alignment: .leading, spacing: 12) {
                            Link(destination: chat) { Label("Chat", systemImage: "bubble.left") }
                            Link(destination: inbox) {
                                Label(labelText("Updates", "Neuigkeiten") + " \((data?.approvals ?? 0) + (data?.updates ?? 0))",
                                      systemImage: "tray")
                            }
                        }
                        .font(.subheadline.weight(.medium))
                    }
                }
            }
        }
        .lineLimit(2)
        .minimumScaleFactor(0.75)
        .privacySensitive()
        .widgetURL(target)
        .containerBackground(for: .widget) {
            LinearGradient(colors: [.blue.opacity(0.22), .cyan.opacity(0.04)], startPoint: .topLeading, endPoint: .bottomTrailing)
        }
    }
}

@main
struct LukasWidgets: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: WidgetStatus.kind, provider: StatusProvider()) { entry in
            StatusView(entry: entry)
        }
        .configurationDisplayName("LUKAS")
        .description(Text(labelText("Chat, activity and pending approvals.", "Chat, Aktivität und offene Freigaben.")))
        .supportedFamilies([.systemSmall, .systemMedium, .accessoryCircular, .accessoryRectangular, .accessoryInline])
    }
}
