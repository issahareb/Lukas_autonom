// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Charts
import LukasKit
import SwiftUI

/// A chart, a calculator or a route inside an answer, as in the dashboard (lukas-ui/src/components/chat-figure.tsx).
struct FigureView: View {
    let figure: ChatFigure

    var body: some View {
        Group {
            switch figure {
            case .chart(let one): ChartedView(one: one)
            case .calculator(let one): CalculatorView(one: one)
            case .route(let one): RouteView(one: one)
            }
        }
        .padding(18)
        .frame(maxWidth: .infinity, alignment: .leading)
        .cardSurface(22)
    }
}

/// The answer is still being written, and half a picture is none.
struct FigureComing: View {
    var body: some View {
        Label(t("Lukas is drawing …", "Lukas zeichnet …"), systemImage: "chart.xyaxis.line").font(.subheadline).foregroundStyle(.muted)
            .padding(18).frame(maxWidth: .infinity, alignment: .leading).cardSurface(22)
    }
}

/// One tap and the maps app starts the navigation.
private struct RouteView: View {
    let one: ChatFigure.Route

    private var way: (symbol: String, name: String) {
        switch one.by {
        case .car: ("car.fill", t("By car", "Mit dem Auto"))
        case .transit: ("tram.fill", t("By bus and train", "Mit Bus und Bahn"))
        case .walk: ("figure.walk", t("On foot", "Zu Fuß"))
        case .bike: ("bicycle", t("By bicycle", "Mit dem Fahrrad"))
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            HStack(spacing: 14) {
                Image(systemName: way.symbol).font(.headline).foregroundStyle(.glowText).frame(width: 44, height: 44).background(Color.sunken, in: .circle).accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 2) {
                    Text(one.to).font(.headline)
                    Text((one.from.isEmpty ? "" : t("from \(one.from)", "ab \(one.from)") + " · ") + way.name).font(.subheadline).foregroundStyle(.muted)
                }
            }
            .accessibilityElement(children: .combine)
            if let apple = one.apple {
                Link(destination: apple) { Text(t("Start the route", "Route starten")).frame(maxWidth: .infinity) }.buttonStyle(.actionWide).accessibilityIdentifier("start-route")
            }
            if let google = one.google {
                Link(t("Open in Google Maps", "In Google Maps öffnen"), destination: google).font(.footnote.weight(.semibold)).foregroundStyle(.muted).frame(maxWidth: .infinity, minHeight: 32)
            }
        }
    }
}

private func amount(_ value: Double?, _ unit: String) -> String { ChatFigure.amount(value, unit, AppLanguage.locale) }

private struct ChartedView: View {
    let one: ChatFigure.Chart
    @State private var selected: String?
    @State private var showsNumbers = false

    private var isSingle: Bool { one.series.count == 1 }
    /// Long names stand better beside a bar than below a column.
    private var isRows: Bool {
        one.kind == .share || one.kind == .bar && isSingle && one.series[0].values.allSatisfy { ($0 ?? -1) >= 0 } && one.labels.contains { $0.count > 7 }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            if !one.title.isEmpty { Text(one.title).font(.headline).accessibilityAddTraits(.isHeader) }
            if !isSingle { legend }
            if isRows { rows } else { plot }
            if let index = place, one.labels.indices.contains(index) {
                ForEach(Array(one.series.enumerated()), id: \.offset) { _, series in
                    if let url = series.source(at:index), let host = url.host {
                        Link(destination:url) { Label(series.name + " · " + host, systemImage:"link").font(.footnote) }
                    }
                }
            }
            DisclosureGroup(isExpanded: $showsNumbers) { numbers } label: { Text(t("Show the numbers", "Zahlen anzeigen")).font(.footnote).foregroundStyle(.muted) }
                .tint(.muted)
        }
    }

    private var legend: some View {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 110), alignment: .leading)], alignment: .leading, spacing: 6) {
            ForEach(Array(one.series.enumerated()), id: \.offset) { place, series in
                HStack(spacing: 7) {
                    RoundedRectangle(cornerRadius: 3).fill(Color.series[place]).frame(width: one.kind == .line ? 14 : 10, height: one.kind == .line ? 3 : 10)
                    Text(series.name).font(.footnote).foregroundStyle(.muted).lineLimit(1)
                }
            }
        }
    }

    private var rows: some View {
        let values = one.series[0].values.map { $0 ?? 0 }, isShare = one.kind == .share
        let whole = isShare ? values.reduce(0, +) : max(values.max() ?? 1, .leastNonzeroMagnitude)
        // The parts of a whole read best from the biggest to the smallest. Other rows may have an order of their own.
        let order = isShare ? values.indices.sorted { values[$0] > values[$1] } : Array(values.indices)
        return VStack(spacing: 12) {
            ForEach(order, id: \.self) { place in
                let part = values[place] / whole
                VStack(spacing: 6) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(one.labels[place]).font(.subheadline)
                        Spacer(minLength: 12)
                        Text(isShare ? part.formatted(.percent.precision(.fractionLength(part < 0.1 ? 0...1 : 0...0)).locale(AppLanguage.locale)) : amount(values[place], one.unit))
                            .font(.subheadline.weight(.semibold)).monospacedDigit()
                    }
                    GeometryReader { space in
                        ZStack(alignment: .leading) {
                            bar.fill(Color.sunken)
                            bar.fill(Color.series[0]).frame(width: max(2, space.size.width * part))
                        }
                    }
                    .frame(height: 10)
                }
                .contentShape(Rectangle())
                .onTapGesture { selected = String(place) }
                .background(selected == String(place) ? Color.sunken : Color.clear)
                .accessibilityElement(children: .combine)
                .accessibilityAction { selected = String(place) }
            }
        }
    }
    private var bar: UnevenRoundedRectangle { UnevenRoundedRectangle(bottomTrailingRadius: 4, topTrailingRadius: 4) }

    /// The place under the finger. Every place has its number as name, because two labels can be the same.
    private var place: Int? { selected.flatMap(Int.init) }

    private var plot: some View {
        let count = one.labels.count, each = max(1, Int((Double(count) / 6).rounded(.up)))
        return Chart {
            ForEach(Array(one.series.enumerated()), id: \.offset) { row, series in
                ForEach(Array(series.values.enumerated()), id: \.offset) { spot, value in
                    if let value {
                        if one.kind == .line {
                            LineMark(x: .value("", String(spot)), y: .value(series.name, value), series: .value("", row))
                                .foregroundStyle(Color.series[row]).lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round, lineJoin: .round))
                            if spot == place ?? count - 1 {
                                PointMark(x: .value("", String(spot)), y: .value(series.name, value)).foregroundStyle(Color.series[row]).symbolSize(70)
                            }
                        } else {
                            BarMark(x: .value("", String(spot)), y: .value(series.name, value), width: isSingle ? .ratio(0.62) : .automatic)
                                .position(by: .value("", row)).foregroundStyle(Color.series[row]).cornerRadius(4)
                                .opacity(place == nil || place == spot ? 1 : 0.45)
                        }
                    }
                }
            }
        }
        .chartXScale(domain: (0..<count).map(String.init))
        .chartXAxis {
            AxisMarks(values: stride(from: 0, to: count, by: each).map(String.init)) { mark in
                AxisValueLabel { if let spot = mark.as(String.self).flatMap(Int.init) { Text(one.labels[spot]).lineLimit(1) } }
            }
        }
        .chartYAxis {
            AxisMarks(position: .leading, values: .automatic(desiredCount: 4)) { mark in
                AxisGridLine().foregroundStyle(Color.line)
                AxisValueLabel { if let value = mark.as(Double.self) { Text(value.formatted(.number.notation(.compactName).locale(AppLanguage.locale))) } }
            }
        }
        .chartLegend(.hidden)
        .chartXSelection(value: $selected).keepsSwipe()
        .frame(height: 210)
        .overlay(alignment: .top) { if let place, one.labels.indices.contains(place) { reading(place) } }
        .sensoryFeedback(.selection, trigger: selected)
        .accessibilityLabel(one.title)
    }

    private func reading(_ place: Int) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(one.labels[place]).font(.caption).foregroundStyle(.muted)
            ForEach(Array(one.series.enumerated()), id: \.offset) { row, series in
                HStack(spacing: 6) {
                    if !isSingle { Capsule().fill(Color.series[row]).frame(width: 12, height: 3) }
                    Text(amount(series.values[place], one.unit)).font(.footnote.weight(.semibold)).monospacedDigit()
                    if !isSingle { Text(series.name).font(.caption).foregroundStyle(.muted).lineLimit(1) }
                }
            }
        }
        .padding(.horizontal, 12).padding(.vertical, 8)
        .background(Color.card, in: .rect(cornerRadius: 12, style: .continuous))
        .overlay { RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(Color.line) }
        .allowsHitTesting(false)
    }

    private var numbers: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            Grid(alignment: .trailing, horizontalSpacing: 20, verticalSpacing: 8) {
                if !isSingle {
                    GridRow { Text(""); ForEach(Array(one.series.enumerated()), id: \.offset) { _, series in Text(series.name).foregroundStyle(.muted) } }
                }
                ForEach(Array(one.labels.enumerated()), id: \.offset) { place, label in
                    GridRow {
                        Text(label).gridColumnAlignment(.leading)
                        ForEach(Array(one.series.enumerated()), id: \.offset) { _, series in
                            if let url = series.source(at:place) {
                                Link(destination: url) {
                                    HStack(spacing: 4) {
                                        Text(amount(series.values[place],one.unit)).monospacedDigit()
                                        Image(systemName: "arrow.up.right").imageScale(.small).accessibilityHidden(true)
                                    }
                                }
                                .accessibilityHint(t("Open source", "Quelle öffnen"))
                            }
                            else { Text(amount(series.values[place],one.unit)).monospacedDigit() } }
                    }
                }
            }
            .font(.footnote).padding(.top, 10)
        }
    }
}

private struct CalculatorView: View {
    let one: ChatFigure.Calculator
    @State private var moved = [String: Double]()
    /// The slider that was moved last. The curve shows what it does.
    @State private var last: String?

    private var settings: [String: Double] { one.given.merging(moved) { $1 } }

    var body: some View {
        let settings = settings, values = one.work(settings), main = one.main
        VStack(alignment: .leading, spacing: 16) {
            if !one.title.isEmpty { Text(one.title).font(.headline).accessibilityAddTraits(.isHeader) }
            VStack(alignment: .leading, spacing: 2) {
                Text(main.name).font(.footnote).foregroundStyle(.muted)
                Text(amount(values[main.id], main.unit)).font(.system(size: 38, weight: .bold, design: .rounded)).monospacedDigit()
                    .contentTransition(.numericText()).lineLimit(1).minimumScaleFactor(0.5)
            }
            .accessibilityElement(children: .combine)
            ForEach(one.results.filter { !$0.isMain }) { result in
                HStack {
                    Text(result.name).foregroundStyle(.muted)
                    Spacer(minLength: 12)
                    Text(amount(values[result.id], result.unit)).fontWeight(.semibold).monospacedDigit()
                }
                .font(.subheadline)
            }
            way(settings, values[main.id])
            ForEach(one.inputs) { input in
                VStack(spacing: 4) {
                    HStack {
                        Text(input.name)
                        Spacer(minLength: 12)
                        Text(amount(settings[input.id], input.unit)).fontWeight(.semibold).monospacedDigit()
                    }
                    .font(.subheadline).accessibilityHidden(true)
                    Slider(value: Binding { settings[input.id] ?? input.value } set: { moved[input.id] = $0; last = input.id }, in: input.min...input.max, step: input.step)
                        .tint(Color.series[0])
                        .accessibilityLabel(input.name).accessibilityValue(amount(settings[input.id], input.unit))
                }
            }
            if !moved.isEmpty {
                Button(t("Reset", "Zurücksetzen"), systemImage: "arrow.counterclockwise") { withAnimation(.snappy) { moved = [:] } }
                    .font(.footnote).foregroundStyle(.muted)
            }
        }
    }

    @ViewBuilder private func way(_ settings: [String: Double], _ now: Double?) -> some View {
        let input = one.inputs.first { $0.id == last } ?? one.inputs[0], points = one.course(settings, along: input.id)
        if points.count > 1 {
            VStack(spacing: 4) {
                Chart {
                    RuleMark(y: .value("", 0)).foregroundStyle(Color.line).lineStyle(StrokeStyle(lineWidth: 1))
                    ForEach(points, id: \.x) { point in
                        LineMark(x: .value(input.name, point.x), y: .value(one.main.name, point.y)).foregroundStyle(Color.series[0]).lineStyle(StrokeStyle(lineWidth: 2, lineCap: .round))
                    }
                    if let now, let x = settings[input.id] {
                        PointMark(x: .value(input.name, x), y: .value(one.main.name, now)).foregroundStyle(Color.series[0]).symbolSize(110)
                    }
                }
                .chartXScale(domain: input.min...input.max).chartXAxis(.hidden).chartYAxis(.hidden)
                .frame(height: 86).accessibilityHidden(true)
                HStack {
                    Text(amount(input.min, input.unit))
                    Spacer()
                    Text(t("\(one.main.name) depending on \(input.name)", "\(one.main.name) abhängig von \(input.name)")).lineLimit(1)
                    Spacer()
                    Text(amount(input.max, input.unit))
                }
                .font(.caption2).foregroundStyle(.muted)
            }
        }
    }
}
