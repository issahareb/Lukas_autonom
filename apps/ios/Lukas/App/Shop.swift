// SPDX-FileCopyrightText: 2026 Issa Hareb <https://issahareb.me>
// SPDX-License-Identifier: AGPL-3.0-only
import Foundation
import LukasKit
import Observation
import StoreKit
import SwiftUI

/// The subscriptions in the App Store. Apple takes the money and signs what was bought, the server
/// of Lukas checks that signature and opens the plan. The app itself decides nothing.
@MainActor @Observable
final class Shop {
    struct Item: Identifiable {
        let id: String
        let price: String
        /// What a year costs per month.
        let perMonth: String?
        let product: Product?
    }
    enum Result { case bought, waiting, cancelled, failed(String?) }
    typealias Claim = @MainActor (String) async throws -> Void

    private(set) var items: [String: Item] = [:]
    private(set) var isLoading = false
    @ObservationIgnored private var claim: Claim?
    @ObservationIgnored private var listener: Task<Void, Never>?

    /// Renewals, purchases on another device and purchases whose way to the server broke off.
    func listen(_ claim: @escaping Claim) {
        close()
        self.claim = claim
        listener = Task { [weak self] in
            for await found in StoreKit.Transaction.unfinished { _ = await self?.settle(found) }
            for await found in StoreKit.Transaction.updates { _ = await self?.settle(found) }
        }
    }

    func close() {
        listener?.cancel()
        listener = nil
        claim = nil
    }

    func load(_ plans: [LukasCloud.Offer.Plan]) async {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-LukasSamplePrices") { items = Self.samples; return }
        #endif
        guard items.isEmpty, !isLoading else { return }
        isLoading = true
        defer { isLoading = false }
        let found = (try? await Product.products(for: plans.flatMap(\.products))) ?? []
        items = Dictionary(uniqueKeysWithValues: found.map { product in
            let isYear = product.subscription?.subscriptionPeriod.unit == .year
            return (product.id, Item(id: product.id, price: product.displayPrice, perMonth: isYear ? (product.price / 12).formatted(product.priceFormatStyle) : nil, product: product))
        })
    }

    /// The account travels with the purchase, so that Apple's messages about it find their way back.
    func buy(_ item: Item, for account: UUID, with purchase: PurchaseAction) async -> Result {
        guard let product = item.product else { return .failed(nil) }
        do {
            switch try await purchase(product, options: [.appAccountToken(account)]) {
            case .success(let found): return await settle(found)
            case .pending: return .waiting
            case .userCancelled: return .cancelled
            @unknown default: return .failed(nil)
            }
        } catch StoreKitError.userCancelled { return .cancelled
        } catch { return .failed(nil) }
    }

    /// Asks the App Store again what this person has bought.
    func restore() async -> Result {
        do { try await AppStore.sync() } catch { return .cancelled }
        var result = Result.failed(t("No running subscription was found for this Apple Account.", "Zu diesem Apple Account gibt es kein laufendes Abo."))
        for await found in StoreKit.Transaction.currentEntitlements {
            if case .verified(let tx) = found, tx.productID.hasPrefix("digital.hareb.lukas.skill.") { continue }
            result = await settle(found)
        }
        return result
    }

    /// Only a purchase that reached the server is finished. Everything else comes back at the next start.
    private func settle(_ found: VerificationResult<StoreKit.Transaction>) async -> Result {
        guard case .verified(let transaction) = found, let claim else { return .failed(nil) }
        do {
            if transaction.productID.hasPrefix("digital.hareb.lukas.skill.") {
                // A pending skill purchase may arrive after an account switch. Never pass it to the subscription handler.
                let state = AppState.shared
                guard let cloud = state.cloud, let buyer = transaction.appAccountToken,
                      transaction.productType == .nonConsumable, state.account?.id == buyer else { return .waiting }
                try await cloud.workspace.receipt(found.jwsRepresentation)
            } else {
                try await claim(found.jwsRepresentation)
            }
            await transaction.finish()
            return .bought
        } catch LukasError.server(_, let message) { return .failed(message)
        } catch { return .failed(t("The purchase is safe, but Lukas cannot be reached. The app tries again on its own.", "Der Kauf ist sicher, aber Lukas ist nicht erreichbar. Die App versucht es von selbst noch einmal.")) }
    }

    #if DEBUG
    /// For pictures without an App Store.
    private static let samples: [String: Item] = Dictionary(uniqueKeysWithValues: [
        Item(id: "digital.hareb.lukas.pro.month", price: "19,99 €", perMonth: nil, product: nil),
        Item(id: "digital.hareb.lukas.pro.year", price: "209,99 €", perMonth: "17,50 €", product: nil),
        Item(id: "digital.hareb.lukas.max.month", price: "39,99 €", perMonth: nil, product: nil),
        Item(id: "digital.hareb.lukas.max.year", price: "399,99 €", perMonth: "33,33 €", product: nil),
    ].map { ($0.id, $0) })
    #endif
}
