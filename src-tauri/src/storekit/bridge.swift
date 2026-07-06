import Foundation
import StoreKit

// Allocate a C string from a Swift String. Caller must free via sk_free_string.
private func cString(from str: String) -> UnsafeMutablePointer<CChar> {
    let ptr = strdup(str)
    return ptr!
}

// C-callable free for strings allocated by this module.
@_cdecl("sk_free_string")
func skFreeString(_ ptr: UnsafeMutablePointer<CChar>?) {
    if let ptr = ptr {
        free(ptr)
    }
}

// Fetch product info synchronously (Product.products is fast, local cache).
@_cdecl("sk_fetch_product")
func skFetchProduct(_ productIdPtr: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>? {
    let productId = String(cString: productIdPtr)

    // StoreKit 2 async API — block on a semaphore for sync return.
    // This is acceptable: Product.products(for:) is a fast local lookup.
    let semaphore = DispatchSemaphore(value: 0)
    var resultJson: String?

    Task {
        do {
            let products = try await Product.products(for: [productId])
            if let product = products.first {
                let json: [String: Any] = [
                    "id": product.id,
                    "displayName": product.displayName,
                    "price": product.displayPrice,
                ]
                let data = try JSONSerialization.data(withJSONObject: json)
                resultJson = String(data: data, encoding: .utf8)
            } else {
                resultJson = nil
            }
        } catch {
            resultJson = nil
        }
        semaphore.signal()
    }
    semaphore.wait()

    guard let json = resultJson else { return nil }
    return cString(from: json)
}

// Initiate purchase. Result delivered via callback (async).
@_cdecl("sk_purchase")
func skPurchase(
    _ productIdPtr: UnsafePointer<CChar>,
    _ callback: @escaping @convention(c) (Bool, UnsafePointer<CChar>?) -> Void
) {
    let productId = String(cString: productIdPtr)

    Task {
        do {
            let products = try await Product.products(for: [productId])
            guard let product = products.first else {
                let errMsg = "Product not found"
                callback(false, errMsg.withCString { $0 })
                return
            }

            let result = try await product.purchase()

            switch result {
            case .success(let verification):
                if case .verified(let transaction) = verification {
                    await transaction.finish()
                    callback(true, nil)
                } else {
                    callback(false, "Purchase verification failed")
                }
            case .userCancelled:
                callback(false, "User cancelled")
            case .pending:
                callback(false, "Purchase pending")
            @unknown default:
                callback(false, "Unknown purchase result")
            }
        } catch {
            let errMsg = "Purchase error: \(error.localizedDescription)"
            callback(false, errMsg.withCString { $0 })
        }
    }
}

// Check entitlement synchronously via local Transaction cache.
@_cdecl("sk_check_entitlement")
func skCheckEntitlement(_ productIdPtr: UnsafePointer<CChar>) -> Bool {
    let productId = String(cString: productIdPtr)

    // Transaction.currentEntitlement(for:) is a local sync check.
    // But the API is async — block on semaphore.
    let semaphore = DispatchSemaphore(value: 0)
    var entitled = false

    Task {
        if case .verified(let transaction) = await Transaction.currentEntitlement(for: productId) {
            entitled = transaction.revocationDate == nil
        }
        semaphore.signal()
    }
    semaphore.wait()

    return entitled
}
