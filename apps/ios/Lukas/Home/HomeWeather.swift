// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import CoreLocation
import Observation
import SwiftUI
import UIKit
import WeatherKit

/// One foreground fix. Neither the location nor weather is written to the
/// account, a chat, a widget container or disk by this controller.
@MainActor @Observable
final class HomeWeather: NSObject, @preconcurrency CLLocationManagerDelegate {
    struct Reading {
        let celsius: Int
        let condition: String
        let symbol: String
        let mark: UIImage
        let legal: URL
        let fetched: Date
    }

    private static let preference = "home.appleWeather.enabled"
    private(set) var enabled = UserDefaults.standard.bool(forKey: HomeWeather.preference)
    private(set) var reading: Reading?
    private(set) var denied = false
    @ObservationIgnored private var manager: CLLocationManager?
    @ObservationIgnored private var request: Task<Void, Never>?
    @ObservationIgnored private var active = false
    @ObservationIgnored private var awaitingFix = false
    @ObservationIgnored private var lastAttempt: Date?

    private func provider() -> CLLocationManager {
        if let manager { return manager }
        let source = CLLocationManager()
        source.desiredAccuracy = kCLLocationAccuracyThreeKilometers
        manager = source
        source.delegate = self
        return source
    }

    func setEnabled(_ choice: Bool) {
        enabled = choice
        UserDefaults.standard.set(choice, forKey: Self.preference)
        guard choice else {
            stop(clear: true)
            denied = false
            return
        }
        let source = provider()
        if source.authorizationStatus == .notDetermined {
            // Only a deliberate change in Settings can show the system prompt.
            source.requestWhenInUseAuthorization()
        }
        refresh()
    }

    func setVisible(_ visible: Bool) {
        active = visible
        if visible { refresh() } else {
            if awaitingFix || (request != nil && reading == nil) { lastAttempt = nil }
            stop(clear: false)
        }
    }

    private func stop(clear: Bool) {
        manager?.stopUpdatingLocation()
        awaitingFix = false
        request?.cancel()
        request = nil
        if clear { reading = nil; lastAttempt = nil }
    }

    private func allowed(_ source: CLLocationManager) -> Bool {
        source.authorizationStatus == .authorizedWhenInUse || source.authorizationStatus == .authorizedAlways
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard enabled else { return }
        refresh()
    }

    func refresh() {
        guard enabled else { return }
        let source = provider()
        denied = source.authorizationStatus == .denied || source.authorizationStatus == .restricted
        guard allowed(source) else {
            stop(clear: true)
            if source.authorizationStatus == .notDetermined && active {
                enabled = false
                UserDefaults.standard.removeObject(forKey: Self.preference)
            }
            return
        }
        guard active, UIApplication.shared.applicationState == .active else { return }
        if let reading, Date.now.timeIntervalSince(reading.fetched) < 600 { return }
        reading = nil
        if let lastAttempt, Date.now.timeIntervalSince(lastAttempt) < 60 { return }
        // Ignore an expired one-shot request and retry on the next tick.
        stop(clear: false)
        lastAttempt = .now
        awaitingFix = true
        source.requestLocation()
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        awaitingFix = false
        if !allowed(manager) { stop(clear: true) }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard awaitingFix, active, enabled, allowed(manager) else { return }
        awaitingFix = false
        guard let fix = locations.last, fix.horizontalAccuracy >= 0,
              CLLocationCoordinate2DIsValid(fix.coordinate),
              abs(fix.timestamp.timeIntervalSinceNow) < 600 else { return }
        // Round on-device even if iOS provided full precision.
        let area = CLLocation(latitude: (fix.coordinate.latitude * 20).rounded() / 20,
                              longitude: (fix.coordinate.longitude * 20).rounded() / 20)
        request = Task { [weak self] in
            guard let self, self.active, self.enabled, self.allowed(manager), !Task.isCancelled,
                  UIApplication.shared.applicationState == .active else { return }
            do {
                let weather = try await WeatherService.shared.weather(for: area, including: .current)
                try Task.checkCancellation()
                let source = try await WeatherService.shared.attribution
                try Task.checkCancellation()
                let session = URLSession(configuration: .ephemeral)
                defer { session.finishTasksAndInvalidate() }
                let (data, _) = try await session.data(from: source.combinedMarkDarkURL)
                guard !Task.isCancelled, active, enabled, allowed(manager),
                      UIApplication.shared.applicationState == .active,
                      let mark = UIImage(data: data),
                      abs(weather.date.timeIntervalSinceNow) < 3600 else { return }
                let temperature = weather.temperature.converted(to: .celsius).value
                guard temperature.isFinite, (-150...100).contains(temperature) else { return }
                reading = Reading(celsius: Int(temperature.rounded()), condition: weather.condition.description,
                                  symbol: weather.symbolName, mark: mark, legal: source.legalPageURL, fetched: .now)
            } catch {
                if !Task.isCancelled { reading = nil }
            }
        }
    }
}

struct HomeWeatherSection: View {
    @Environment(AppState.self) private var app
    @Environment(\.openURL) private var openURL

    var body: some View {
        let weather = app.homeWeather
        Section {
            Toggle(t("Local weather", "Wetter vor Ort"), isOn: Binding(
                get: { weather.enabled }, set: { weather.setEnabled($0) }
            )).accessibilityIdentifier("home-weather-toggle")
            if weather.enabled && weather.denied {
                Button(t("Open location settings", "Standort in iOS erlauben")) {
                    if let settings = URL(string: UIApplication.openSettingsURLString) { openURL(settings) }
                }
            }
        } header: {
            Text(t("Home", "Startseite"))
        } footer: {
            Text(t("With your permission, your approximate location goes to Apple Weather while Home is visible.",
                   "Mit deiner Freigabe geht dein ungefährer Standort an Apple Wetter, während die Startseite sichtbar ist."))
        }
    }
}

struct LocalWeatherTile: View {
    let reading: HomeWeather.Reading
    let height: CGFloat

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 5) {
                Text(String(reading.celsius) + " °C").font(.title2.bold()).minimumScaleFactor(0.7)
                Spacer(minLength: 0)
                Image(systemName: reading.symbol).accessibilityHidden(true)
            }
            Text(reading.condition).font(.subheadline.weight(.medium)).fixedSize(horizontal: false, vertical: true)
            Link(destination: reading.legal) {
                HStack(spacing: 6) {
                    Image(uiImage: reading.mark).resizable().scaledToFit().frame(maxWidth: 94, maxHeight: 18)
                    Image(systemName: "info.circle").font(.caption)
                }
                .frame(minHeight: 44).contentShape(.rect)
            }
            .accessibilityLabel(t("Apple Weather data sources", "Datenquellen von Apple Wetter"))
        }
        .foregroundStyle(.black).tint(.black)
        .padding(.horizontal, 14).padding(.top, 12)
        .frame(maxWidth: .infinity, minHeight: height, alignment: .leading)
        .background(BentoPalette.stone, in: .rect(cornerRadius: 22, style: .continuous))
        .accessibilityIdentifier("bento-weather")
    }
}
