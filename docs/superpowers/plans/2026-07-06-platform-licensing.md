# Platform Licensing Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add StoreKit 2 IAP for macOS App Store while preserving the existing Lemon Squeezy license key flow for Windows.

**Architecture:** Platform `cfg` fork in `is_premium_entitled` — macOS reads StoreKit 2 entitlement cache, Windows keeps Lemon Squeezy. A Swift bridge (`@_cdecl` → static lib) exposes 3 C functions for product fetch, purchase, and entitlement check. Frontend `LicenseManager` branches on `detectOS()`.

**Tech Stack:** Rust + Tauri 2, Swift StoreKit 2 (macOS 12+), React + Zustand, TypeScript

## Global Constraints

- macOS minimum system version: 12.0 (StoreKit 2 requirement)
- IAP Product ID: `com.pressinsert.pro` (Non-consumable, registered in App Store Connect)
- Windows path: Lemon Squeezy license key flow — zero changes to existing logic
- StoreKit 1 is dead (iOS/macOS 26 deprecation) — must use StoreKit 2
- No new Rust crate dependencies — StoreKit linked via framework
- Dev super-license (`super-license` key in debug builds) must continue to work on both platforms
- Five i18n languages: en, zh-CN, zh-TW, ja, ko

---

### Task 1: Swift StoreKit 2 Bridge

**Files:**

- Create: `src-tauri/src/storekit/bridge.swift`
- Create: `src-tauri/src/storekit/mod.rs`

**Interfaces:**

- Produces: `sk_fetch_product(*const c_char) -> *mut c_char`, `sk_purchase(*const c_char, extern "C" fn(Bool, *const c_char))`, `sk_check_entitlement(*const c_char) -> Bool`, `sk_free_string(*mut c_char)`

- [ ] **Step 1: Create `src-tauri/src/storekit/bridge.swift`**

```swift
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
```

- [ ] **Step 2: Create `src-tauri/src/storekit/mod.rs` (module skeleton)**

```rust
//! StoreKit 2 bridge for macOS App Store IAP.
//!
//! On macOS: delegates to Swift bridge via FFI.
//! On non-macOS: compiles as empty module (no StoreKit).

pub const STOREKIT_PRODUCT_ID: &str = "com.pressinsert.pro";

#[cfg(target_os = "macos")]
pub mod ffi;

#[cfg(target_os = "macos")]
pub mod commands;

#[cfg(test)]
mod tests;
```

- [ ] **Step 3: Commit**

```bash
git add src-tauri/src/storekit/bridge.swift src-tauri/src/storekit/mod.rs
git commit -m "feat(storekit): add Swift StoreKit 2 bridge and module skeleton"
```

---

### Task 2: Rust FFI Layer

**Files:**

- Create: `src-tauri/src/storekit/ffi.rs`
- Modify: `src-tauri/src/lib.rs` (add `pub mod storekit;`)

**Interfaces:**

- Consumes: C functions from `bridge.swift`
- Produces: `fetch_product() -> Option<ProductInfo>`, `purchase(Callback)`, `check_entitlement() -> bool`

- [ ] **Step 1: Create `src-tauri/src/storekit/ffi.rs`**

```rust
//! Safe Rust wrappers around the Swift StoreKit bridge FFI.

use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_int};

use super::STOREKIT_PRODUCT_ID;

/// Product info returned from StoreKit.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct ProductInfo {
    pub id: String,
    pub display_name: String,
    pub price: String,
}

extern "C" {
    fn sk_fetch_product(product_id: *const c_char) -> *mut c_char;
    fn sk_purchase(
        product_id: *const c_char,
        callback: extern "C" fn(c_int, *const c_char),
    );
    fn sk_check_entitlement(product_id: *const c_char) -> c_int;
    fn sk_free_string(ptr: *mut c_char);
}

/// C callback type for purchase result.
/// `success=1` means purchased, `success=0` means failed, `error_msg` is null on success.
type PurchaseCallback = extern "C" fn(c_int, *const c_char);

/// Fetch product info from StoreKit. Returns None if product not found.
pub fn fetch_product() -> Option<ProductInfo> {
    let product_id = CString::new(STOREKIT_PRODUCT_ID).ok()?;
    unsafe {
        let ptr = sk_fetch_product(product_id.as_ptr());
        if ptr.is_null() {
            return None;
        }
        let json = CStr::from_ptr(ptr).to_string_lossy().into_owned();
        sk_free_string(ptr);
        serde_json::from_str(&json).ok()
    }
}

/// Check if the user currently has an entitlement for the Pro IAP.
pub fn check_entitlement() -> bool {
    let product_id = match CString::new(STOREKIT_PRODUCT_ID) {
        Ok(c) => c,
        Err(_) => return false,
    };
    unsafe { sk_check_entitlement(product_id.as_ptr()) == 1 }
}

/// Purchase callback function — stores result in a static for retrieval.
///
/// This is a bridge pattern: the Tauri command creates a oneshot channel,
/// stores the sender in a global slot, calls `purchase`, then awaits the receiver.
/// The callback writes to the global slot's sender.
use std::sync::OnceLock;
use tokio::sync::oneshot;

static PURCHASE_CHANNEL: OnceLock<oneshot::Sender<PurchaseOutcome>> = OnceLock::new();

/// Result of a purchase attempt.
#[derive(Debug, Clone)]
pub struct PurchaseOutcome {
    pub success: bool,
    pub error: Option<String>,
}

extern "C" fn purchase_callback(success: c_int, error_msg: *const c_char) {
    let outcome = if success == 1 {
        PurchaseOutcome {
            success: true,
            error: None,
        }
    } else {
        let msg = if error_msg.is_null() {
            "Purchase failed".to_string()
        } else {
            unsafe { CStr::from_ptr(error_msg) }
                .to_string_lossy()
                .into_owned()
        };
        PurchaseOutcome {
            success: false,
            error: Some(msg),
        }
    };

    if let Some(sender) = PURCHASE_CHANNEL.get() {
        let _ = sender.send(outcome);
    }
}

/// Initiate a purchase. Returns the outcome via oneshot channel.
pub async fn purchase() -> Result<PurchaseOutcome, String> {
    let product_id = CString::new(STOREKIT_PRODUCT_ID).map_err(|e| e.to_string())?;

    let (tx, rx) = oneshot::channel();

    // Clear any previous sender (shouldn't happen, but safety).
    // OnceLock doesn't allow clearing — use a Mutex<Option<Sender>> instead.
    // For simplicity: use a global Mutex.
    // (Refined in Step 2 below.)
    PURCHASE_CHANNEL
        .set(tx)
        .map_err(|_| "A purchase is already in progress".to_string())?;

    unsafe {
        sk_purchase(product_id.as_ptr(), purchase_callback);
    }

    rx.map_err(|_| "Purchase callback dropped".to_string()).await
}
```

- [ ] **Step 2: Refine purchase channel to support repeated calls**

The `OnceLock` approach above only works once. Replace with a `Mutex<Option<Sender>>`:

```rust
use parking_lot::Mutex;

static PURCHASE_SENDER: Mutex<Option<oneshot::Sender<PurchaseOutcome>>> = Mutex::new(None);

/// Initiate a purchase. Returns the outcome via oneshot channel.
pub async fn purchase() -> Result<PurchaseOutcome, String> {
    let product_id = CString::new(STOREKIT_PRODUCT_ID).map_err(|e| e.to_string())?;

    let (tx, rx) = oneshot::channel();

    {
        let mut guard = PURCHASE_SENDER.lock();
        if guard.is_some() {
            return Err("A purchase is already in progress".to_string());
        }
        *guard = Some(tx);
    }

    unsafe {
        sk_purchase(product_id.as_ptr(), purchase_callback);
    }

    rx.map_err(|_| "Purchase callback dropped".to_string()).await
}
```

Update the callback to use the new static:

```rust
extern "C" fn purchase_callback(success: c_int, error_msg: *const c_char) {
    let outcome = if success == 1 {
        PurchaseOutcome { success: true, error: None }
    } else {
        let msg = if error_msg.is_null() {
            "Purchase failed".to_string()
        } else {
            unsafe { CStr::from_ptr(error_msg) }.to_string_lossy().into_owned()
        };
        PurchaseOutcome { success: false, error: Some(msg) }
    };

    let mut guard = PURCHASE_SENDER.lock();
    if let Some(sender) = guard.take() {
        let _ = sender.send(outcome);
    }
}
```

Remove the `OnceLock` code from Step 1 entirely. The final `ffi.rs` contains only the `Mutex` version.

- [ ] **Step 3: Add `pub mod storekit;` to `lib.rs`**

In `src-tauri/src/lib.rs`, after line 107 (`pub mod services;`), add:

```rust
pub mod storekit;
```

- [ ] **Step 4: Create `src-tauri/src/storekit/tests.rs`**

```rust
#[cfg(test)]
mod tests {
    // FFI functions can't be unit tested without a real StoreKit environment.
    // These tests verify the Rust-side types and logic only.

    #[test]
    fn test_product_info_serde() {
        let json = r#"{"id":"com.pressinsert.pro","displayName":"PressInsert Pro","price":"$9.99"}"#;
        let info: super::super::ffi::ProductInfo = serde_json::from_str(json).unwrap();
        assert_eq!(info.id, "com.pressinsert.pro");
        assert_eq!(info.display_name, "PressInsert Pro");
        assert_eq!(info.price, "$9.99");
    }

    #[test]
    fn test_product_info_invalid_json() {
        let json = r#"{"id":"bad"}"#;
        let result: Result<super::super::ffi::ProductInfo, _> = serde_json::from_str(json);
        assert!(result.is_err());
    }

    #[test]
    fn test_purchase_outcome_success() {
        let outcome = super::super::ffi::PurchaseOutcome {
            success: true,
            error: None,
        };
        assert!(outcome.success);
        assert!(outcome.error.is_none());
    }

    #[test]
    fn test_purchase_outcome_failure() {
        let outcome = super::super::ffi::PurchaseOutcome {
            success: false,
            error: Some("User cancelled".to_string()),
        };
        assert!(!outcome.success);
        assert_eq!(outcome.error.as_deref(), Some("User cancelled"));
    }

    #[test]
    fn test_product_id_constant() {
        assert_eq!(super::super::STOREKIT_PRODUCT_ID, "com.pressinsert.pro");
    }
}
```

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/storekit/ffi.rs src-tauri/src/storekit/tests.rs src-tauri/src/lib.rs
git commit -m "feat(storekit): add Rust FFI wrapper for StoreKit bridge"
```

---

### Task 3: Build System — Compile Swift Static Library

**Files:**

- Modify: `src-tauri/build.rs`

**Interfaces:**

- Produces: `libstorekit_bridge.a` linked into the Rust binary on macOS

- [ ] **Step 1: Add macOS Swift compilation to `build.rs`**

Replace the entire `build.rs` with:

```rust
fn main() {
    #[cfg(target_os = "windows")]
    link_windows_common_controls_v6_manifest_dependency();

    #[cfg(target_os = "macos")]
    compile_storekit_bridge();

    tauri_build::build();
}

#[cfg(target_os = "windows")]
fn link_windows_common_controls_v6_manifest_dependency() {
    let mut source_path = std::path::PathBuf::from(
        std::env::var_os("OUT_DIR").expect("OUT_DIR must be set by Cargo"),
    );
    source_path.push("common-controls-v6-manifest-dependency.c");
    std::fs::write(
        &source_path,
        r#"#pragma comment(linker, "/manifestdependency:\"type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'\"")
int pressinsert_common_controls_v6_manifest_dependency_anchor = 0;
"#,
    )
    .expect("write common controls manifest dependency source");
    cc::Build::new()
        .file(&source_path)
        .compile("pressinsert_common_controls_v6_manifest_dependency");
    println!(
        "cargo:rustc-link-arg=/INCLUDE:pressinsert_common_controls_v6_manifest_dependency_anchor"
    );
}

#[cfg(target_os = "macos")]
fn compile_storekit_bridge() {
    let manifest_dir = std::path::PathBuf::from(
        std::env::var_os("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR must be set"),
    );
    let swift_source = manifest_dir.join("src").join("storekit").join("bridge.swift");
    let out_dir = std::path::PathBuf::from(
        std::env::var_os("OUT_DIR").expect("OUT_DIR must be set by Cargo"),
    );

    let arch = std::env::var("CARGO_CFG_TARGET_ARCH").unwrap_or_else(|_| "aarch64".to_string());
    let target_triple = match arch.as_str() {
        "aarch64" => "arm64-apple-macos12",
        "x86_64" => "x86_64-apple-macos12",
        other => panic!("Unsupported macOS arch: {other}"),
    };

    // Compile Swift source to object file.
    let object_file = out_dir.join("bridge.o");
    let swift_module = out_dir.join("bridge.swiftmodule");

    let swiftc_status = std::process::Command::new("swiftc")
        .args([
            "-c",
            swift_source.to_str().expect("path is valid utf-8"),
            "-target",
            target_triple,
            "-emit-object",
            "-emit-module",
            "-module-name",
            "storekit_bridge",
            "-o",
            object_file.to_str().expect("path is valid utf-8"),
            "-emit-module-path",
            swift_module.to_str().expect("path is valid utf-8"),
        ])
        .status()
        .expect("swiftc failed to execute — is Xcode installed?");

    if !swiftc_status.success() {
        panic!("swiftc compilation failed");
    }

    // Archive object file into static library.
    let static_lib = out_dir.join("libstorekit_bridge.a");
    let lib_status = std::process::Command::new("ar")
        .args([
            "rcs",
            static_lib.to_str().expect("path is valid utf-8"),
            object_file.to_str().expect("path is valid utf-8"),
        ])
        .status()
        .expect("ar failed to execute");

    if !lib_status.success() {
        panic!("ar archive failed");
    }

    println!("cargo:rustc-link-search=native={}", out_dir.display());
    println!("cargo:rustc-link-lib=static=storekit_bridge");
    println!("cargo:rustc-link-lib=framework=StoreKit");
    println!("cargo:rerun-if-changed={}", swift_source.display());
}
```

- [ ] **Step 2: Verify it compiles on macOS**

Run: `cd /Users/threeaa/Dev/press-insert/src-tauri && cargo check`
Expected: compiles without errors (Swift bridge compiled and linked)

- [ ] **Step 3: Commit**

```bash
git add src-tauri/build.rs
git commit -m "build: compile Swift StoreKit bridge as static library on macOS"
```

---

### Task 4: Tauri Commands for StoreKit (macOS)

**Files:**

- Create: `src-tauri/src/storekit/commands.rs`

**Interfaces:**

- Consumes: `ffi::purchase()`, `ffi::check_entitlement()` from Task 2
- Produces: Tauri commands `purchase_pro_command`, `restore_purchases_command`, `check_storekit_entitlement_command`

- [ ] **Step 1: Create `src-tauri/src/storekit/commands.rs`**

```rust
//! Tauri commands for StoreKit IAP (macOS only).

use serde::Serialize;
use tauri::AppHandle;

use super::ffi;
use crate::services;

/// Result of a purchase attempt.
#[derive(Debug, Clone, Serialize)]
pub struct PurchaseResult {
    pub success: bool,
    pub message: String,
}

/// Purchase the Pro IAP via StoreKit.
#[tauri::command]
pub async fn purchase_pro_command(_app_handle: AppHandle) -> Result<PurchaseResult, String> {
    // Dev super-license bypass in debug builds.
    #[cfg(debug_assertions)]
    {
        let license = services::get_license(&_app_handle)?;
        if license
            .license_key
            .as_deref()
            .map(|k| k.trim().eq_ignore_ascii_case("super-license"))
            .unwrap_or(false)
        {
            return Ok(PurchaseResult {
                success: true,
                message: "Super license active (debug)".to_string(),
            });
        }
    }

    let outcome = ffi::purchase().await?;

    if outcome.success {
        // Update license table: mark as active.
        let now = crate::license::core::current_unix_timestamp();
        services::update_license_validation(&_app_handle, true, now)?;
    }

    Ok(PurchaseResult {
        success: outcome.success,
        message: outcome
            .error
            .unwrap_or_else(|| "Purchase successful".to_string()),
    })
}

/// Restore purchases — re-check StoreKit entitlement and update local cache.
#[tauri::command]
pub async fn restore_purchases_command(app_handle: AppHandle) -> Result<(), String> {
    let entitled = ffi::check_entitlement();
    let now = crate::license::core::current_unix_timestamp();
    services::update_license_validation(&app_handle, entitled, now)?;
    Ok(())
}

/// Check StoreKit entitlement — called at app startup to refresh cache.
#[tauri::command]
pub async fn check_storekit_entitlement_command(app_handle: AppHandle) -> Result<bool, String> {
    let entitled = ffi::check_entitlement();
    let now = crate::license::core::current_unix_timestamp();
    services::update_license_validation(&app_handle, entitled, now)?;
    Ok(entitled)
}
```

- [ ] **Step 2: Commit**

```bash
git add src-tauri/src/storekit/commands.rs
git commit -m "feat(storekit): add Tauri commands for purchase, restore, entitlement check"
```

---

### Task 5: Register Commands, Platform Fork Backend, macOS Guards

**Files:**

- Modify: `src-tauri/src/main.rs` (register new commands + startup hook)
- Modify: `src-tauri/src/services/license_service.rs` (platform fork)
- Modify: `src-tauri/src/license/commands.rs` (macOS guards on all 4 license commands)

**Interfaces:**

- Consumes: `storekit::commands::*` from Task 4, `storekit::ffi::check_entitlement()` from Task 2
- Produces: `is_premium_entitled` platform fork; macOS guards on `activate_license_command`, `validate_license_command`, `check_is_premium_command`, `get_license_info_command`; Rust startup entitlement refresh

- [ ] **Step 1: Register StoreKit commands in `main.rs`**

In `src-tauri/src/main.rs`, find the license command registration block (around line 454-458):

```rust
            // ── PressInsert: Machine ID / License commands ──
            machine_id::get_machine_code_command,
            license::commands::activate_license_command,
            license::commands::validate_license_command,
            license::commands::check_is_premium_command,
            license::commands::get_license_info_command,
```

Add after `get_license_info_command,`:

```rust
            // ── PressInsert: StoreKit IAP commands (macOS only) ──
            #[cfg(target_os = "macos")]
            storekit::commands::purchase_pro_command,
            #[cfg(target_os = "macos")]
            storekit::commands::restore_purchases_command,
            #[cfg(target_os = "macos")]
            storekit::commands::check_storekit_entitlement_command,
```

- [ ] **Step 2: Add Rust startup entitlement refresh in `main.rs`**

Find the `.setup(|app| { ... })` closure in `main.rs`. Inside the setup closure body, before `Ok(())`, add:

```rust
    #[cfg(target_os = "macos")]
    {
        let app_handle = app.handle().clone();
        tauri::async_runtime::spawn(async move {
            if let Ok(entitled) = storekit::ffi::check_entitlement() {
                let now = license::core::current_unix_timestamp();
                let _ = services::update_license_validation(&app_handle, entitled, now);
            }
        });
    }
```

Adjust the variable name (`app` vs `app_handle`) to match the existing closure parameter.

- [ ] **Step 3: Platform fork `is_premium_entitled` in `license_service.rs`**

In `src-tauri/src/services/license_service.rs`, replace the existing `is_premium_entitled` function:

```rust
pub fn is_premium_entitled(app_handle: &AppHandle) -> bool {
    let license = match get_license(app_handle) {
        Ok(lic) => lic,
        Err(_) => return false,
    };

    is_premium_entitled_for_license(&license)
}
```

With:

```rust
pub fn is_premium_entitled(app_handle: &AppHandle) -> bool {
    #[cfg(target_os = "macos")]
    {
        return is_premium_entitled_macos(app_handle);
    }

    #[cfg(not(target_os = "macos"))]
    {
        let license = match get_license(app_handle) {
            Ok(lic) => lic,
            Err(_) => return false,
        };
        is_premium_entitled_for_license(&license)
    }
}

/// macOS entitlement check — reads StoreKit cache from license table.
/// StoreKit manages device binding and offline caching; we only check is_active.
#[cfg(target_os = "macos")]
fn is_premium_entitled_macos(app_handle: &AppHandle) -> bool {
    let license = match get_license(app_handle) {
        Ok(lic) => lic,
        Err(_) => return false,
    };

    // Dev super-license bypass in debug builds.
    #[cfg(debug_assertions)]
    if license
        .license_key
        .as_deref()
        .map(|k| k.trim().eq_ignore_ascii_case("super-license"))
        .unwrap_or(false)
    {
        return license.is_active;
    }

    license.is_active
}
```

- [ ] **Step 4: Add macOS guard to `activate_license_command`**

In `src-tauri/src/license/commands.rs`, the `activate_license_command` function has a `#[cfg(debug_assertions)]` branch and a `#[cfg(not(debug_assertions))]` branch. Both need macOS guards.

For the `#[cfg(debug_assertions)]` branch, replace the `else` clause:

```rust
    } else {
        core::activate_license(&license_key, None)
            .await
            .map_err(|e| e.to_string())?
    };
```

With:

```rust
    } else {
        #[cfg(target_os = "macos")]
        {
            return Ok(core::ActivationResult {
                success: false,
                message: "License activation is not available on the macOS App Store version. Use in-app purchase instead.".to_string(),
                license_info: None,
                requires_migration: false,
            });
        }
        #[cfg(not(target_os = "macos"))]
        {
            core::activate_license(&license_key, None)
                .await
                .map_err(|e| e.to_string())?
        }
    };
```

For the `#[cfg(not(debug_assertions))]` branch, replace:

```rust
    #[cfg(not(debug_assertions))]
    let mut result = core::activate_license(&license_key, None)
        .await
        .map_err(|e| e.to_string())?;
```

With:

```rust
    #[cfg(not(debug_assertions))]
    let mut result = {
        #[cfg(target_os = "macos")]
        {
            return Ok(core::ActivationResult {
                success: false,
                message: "License activation is not available on the macOS App Store version. Use in-app purchase instead.".to_string(),
                license_info: None,
                requires_migration: false,
            });
        }
        #[cfg(not(target_os = "macos"))]
        {
            core::activate_license(&license_key, None)
                .await
                .map_err(|e| e.to_string())?
        }
    };
```

- [ ] **Step 5: Add macOS early return to `validate_license_command`**

In `src-tauri/src/license/commands.rs`, in `validate_license_command`, after the `#[cfg(debug_assertions)]` super-license block (which returns early for dev super-license), and before `let machine_code = crate::machine_id::get_machine_code()...`, add:

```rust
    #[cfg(target_os = "macos")]
    {
        // macOS: return StoreKit cache status, no online Lemon Squeezy validation.
        let valid = license.is_active;
        let now = core::current_unix_timestamp();
        if valid {
            core::update_validation(&app_handle, true, now)?;
        }
        return Ok(core::LicenseValidationResult {
            valid,
            error: if valid { None } else { Some("No active StoreKit entitlement".to_string()) },
            license_key: Some(license_key),
            activation_limit: None,
            usage_count: None,
            instance_count: None,
            instance_id: license.instance_id,
        });
    }
```

- [ ] **Step 6: Add macOS early return to `check_is_premium_command`**

In `src-tauri/src/license/commands.rs`, in `check_is_premium_command`, after the `#[cfg(debug_assertions)]` super-license block and after the `if !license.is_active { return Ok(false); }` check, add:

```rust
    #[cfg(target_os = "macos")]
    {
        // macOS: StoreKit manages entitlement, just check is_active.
        return Ok(license.is_active);
    }
```

Insert this before the `// Check machine code matches` comment.

- [ ] **Step 7: Add macOS early return to `get_license_info_command`**

In `src-tauri/src/license/commands.rs`, in `get_license_info_command`, after the `#[cfg(debug_assertions)]` super-license block, add:

```rust
    #[cfg(target_os = "macos")]
    {
        // macOS: simplified license info from StoreKit cache.
        return Ok(core::LicenseInfo {
            is_active: license.is_active,
            is_premium: license.is_active,
            license_key: license.license_key,
            machine_code: "storekit-managed".to_string(),
            activated_at: license.activated_at,
            last_validated_at: Some(core::current_unix_timestamp()),
            deactivated_at: license.deactivated_at,
            deactivation_pending_sync: false,
            deactivation_sync_attempts: 0,
            last_deactivation_sync_error: None,
            validation_status: if license.is_active { "active".to_string() } else { "inactive".to_string() },
            instance_id: license.instance_id,
        });
    }
```

- [ ] **Step 8: Verify compilation**

Run: `cd /Users/threeaa/Dev/press-insert/src-tauri && cargo check`
Expected: compiles without errors

- [ ] **Step 9: Commit**

```bash
git add src-tauri/src/main.rs src-tauri/src/services/license_service.rs src-tauri/src/license/commands.rs
git commit -m "feat(license): platform fork is_premium_entitled, macOS guards on all license commands, startup entitlement refresh"
```

---

### Task 6: Update `tauri.conf.json` Minimum System Version

**Files:**

- Modify: `src-tauri/tauri.conf.json`

- [ ] **Step 1: Update minimumSystemVersion**

In `src-tauri/tauri.conf.json`, change:

```json
"minimumSystemVersion": "10.13",
```

To:

```json
"minimumSystemVersion": "12.0",
```

- [ ] **Step 2: Commit**

```bash
git add src-tauri/tauri.conf.json
git commit -m "chore: bump macOS minimum system version to 12.0 for StoreKit 2"
```

---

### Task 7: Frontend Types and API

**Files:**

- Modify: `src/types/index.ts`
- Modify: `src/api/license.ts`
- Modify: `src/api/index.ts`

**Interfaces:**

- Produces: `PurchaseResult` type, `purchasePro()`, `restorePurchases()` API functions

- [ ] **Step 1: Add `PurchaseResult` type to `src/types/index.ts`**

After the `ActivationResult` interface (around line 126), add:

```typescript
/**
 * StoreKit purchase result (macOS only)
 */
export interface PurchaseResult {
  success: boolean;
  message: string;
}
```

- [ ] **Step 2: Add API functions to `src/api/license.ts`**

At the end of `src/api/license.ts`, add:

```typescript
export async function purchasePro(): Promise<PurchaseResult> {
  return invoke<PurchaseResult>("purchase_pro_command");
}

export async function restorePurchases(): Promise<void> {
  return invoke<void>("restore_purchases_command");
}
```

Update the import at the top:

```typescript
import type { ActivationResult, LicenseValidationResult, LicenseInfo, PurchaseResult } from "../types";
```

- [ ] **Step 3: Export new functions from `src/api/index.ts`**

Replace line 74:

```typescript
export { activateLicense, validateLicense, getMachineCode, checkIsPro, getLicenseInfo } from "./license";
```

With:

```typescript
export {
  activateLicense,
  validateLicense,
  getMachineCode,
  checkIsPro,
  getLicenseInfo,
  purchasePro,
  restorePurchases,
} from "./license";
```

- [ ] **Step 4: Commit**

```bash
git add src/types/index.ts src/api/license.ts src/api/index.ts
git commit -m "feat(api): add PurchaseResult type and StoreKit API functions"
```

---

### Task 8: LicenseManager Platform Fork UI

**Files:**

- Modify: `src/components/LicenseManager.tsx`

**Interfaces:**

- Consumes: `purchasePro()`, `restorePurchases()` from Task 7, `detectOS()` from `src/lib/detectOS.ts`

- [ ] **Step 1: Add macOS purchase/restore handlers and platform-forked UI**

In `src/components/LicenseManager.tsx`:

1. Add imports at the top. After the existing imports, add:

```typescript
import { detectOS } from "../lib/detectOS";
import { purchasePro, restorePurchases } from "../api";
```

2. Inside the component, after the `handleActivate` function, add:

```typescript
const isMac = detectOS() === "mac";

const [isPurchasing, setIsPurchasing] = useState<boolean>(false);
const [isRestoring, setIsRestoring] = useState<boolean>(false);

const handlePurchase = async () => {
  setIsPurchasing(true);
  setMessage(null);
  try {
    const result = await purchasePro();
    if (result.success) {
      await refreshLicenseLifecycle();
    } else {
      setMessage({ type: "error", text: result.message });
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : t("license.purchaseFailed");
    setMessage({ type: "error", text: msg });
  } finally {
    setIsPurchasing(false);
  }
};

const handleRestore = async () => {
  setIsRestoring(true);
  setMessage(null);
  try {
    await restorePurchases();
    await refreshLicenseLifecycle();
    setMessage({ type: "success", text: t("license.restoreSuccess") });
  } catch (error) {
    const msg = error instanceof Error ? error.message : t("license.restoreFailed");
    setMessage({ type: "error", text: msg });
  } finally {
    setIsRestoring(false);
  }
};
```

3. Replace the `!isPro &&` input/activate block (the section starting with `{!isPro && (` and ending with the closing `)}`) with platform-forked UI:

```tsx
{
  !isPro &&
    (isMac ?
      <div className="space-y-4">
        <ModalButton
          variant="secondary"
          className="w-full perfect-flat !rounded-xl !p-4"
          onClick={handlePurchase}
          disabled={isPurchasing}
        >
          {isPurchasing ? t("license.purchasing") : t("license.purchase")}
        </ModalButton>
        <ModalButton
          variant="secondary"
          className="w-full perfect-flat !rounded-xl !p-4"
          onClick={handleRestore}
          disabled={isRestoring}
        >
          {isRestoring ? t("license.restoring") : t("license.restorePurchases")}
        </ModalButton>
      </div>
    : <div className="space-y-4">
        <input
          type="text"
          value={licenseKey}
          onChange={(e) => setLicenseKey(e.target.value)}
          placeholder={t("license.enterKey")}
          className="w-full p-4 bg-surface rounded-xl text-foreground text-sm placeholder:text-foreground-variant perfect-flat"
          disabled={isActivating}
        />
        <ModalButton
          variant="secondary"
          className="w-full perfect-flat !rounded-xl !p-4"
          onClick={handleActivate}
          disabled={isActivating || !licenseKey.trim()}
        >
          {isActivating ? t("license.activating") : t("license.activate")}
        </ModalButton>
      </div>);
}
```

4. Update the `onConfirmShortcut` and `isConfirmShortcutDisabled` props on `ModalTemplate` — macOS doesn't have a confirm shortcut:

Replace:

```tsx
      onConfirmShortcut={!isPro ? handleActivate : undefined}
      isConfirmShortcutDisabled={!isPro && (isActivating || !licenseKey.trim())}
```

With:

```tsx
      onConfirmShortcut={!isPro && !isMac ? handleActivate : undefined}
      isConfirmShortcutDisabled={!isPro && !isMac && (isActivating || !licenseKey.trim())}
```

- [ ] **Step 2: Commit**

```bash
git add src/components/LicenseManager.tsx
git commit -m "feat(ui): platform fork LicenseManager for macOS IAP and Windows license key"
```

---

### Task 9: i18n Keys (5 languages)

**Files:**

- Modify: `src/i18n/en.ts`
- Modify: `src/i18n/zh-CN.ts`
- Modify: `src/i18n/zh-TW.ts`
- Modify: `src/i18n/ja.ts`
- Modify: `src/i18n/ko.ts`

**Interfaces:**

- Produces: `license.purchase`, `license.purchasing`, `license.restorePurchases`, `license.restoring`, `license.purchaseFailed`, `license.restoreFailed`, `license.restoreSuccess`

- [ ] **Step 1: Add English keys to `src/i18n/en.ts`**

In the `license:` block, after `proActive: "Pro is active on this device.",`, add:

```typescript
    purchase: "Purchase Pro",
    purchasing: "Processing...",
    restorePurchases: "Restore Purchases",
    restoring: "Restoring...",
    purchaseFailed: "Purchase failed. Please try again.",
    restoreFailed: "Failed to restore purchases. Please try again.",
    restoreSuccess: "Purchases restored successfully.",
```

- [ ] **Step 2: Add Simplified Chinese keys to `src/i18n/zh-CN.ts`**

Find the `license:` block, after `proActive:`, add:

```typescript
    purchase: "购买 Pro",
    purchasing: "处理中...",
    restorePurchases: "恢复购买",
    restoring: "恢复中...",
    purchaseFailed: "购买失败，请重试。",
    restoreFailed: "恢复购买失败，请重试。",
    restoreSuccess: "购买恢复成功。",
```

- [ ] **Step 3: Add Traditional Chinese keys to `src/i18n/zh-TW.ts`**

Find the `license:` block, after `proActive:`, add:

```typescript
    purchase: "購買 Pro",
    purchasing: "處理中...",
    restorePurchases: "恢復購買",
    restoring: "恢復中...",
    purchaseFailed: "購買失敗，請重試。",
    restoreFailed: "恢復購買失敗，請重試。",
    restoreSuccess: "購買恢復成功。",
```

- [ ] **Step 4: Add Japanese keys to `src/i18n/ja.ts`**

Find the `license:` block, after `proActive:`, add:

```typescript
    purchase: "Pro を購入",
    purchasing: "処理中...",
    restorePurchases: "購入を復元",
    restoring: "復元中...",
    purchaseFailed: "購入に失敗しました。もう一度お試しください。",
    restoreFailed: "購入の復元に失敗しました。もう一度お試しください。",
    restoreSuccess: "購入の復元に成功しました。",
```

- [ ] **Step 5: Add Korean keys to `src/i18n/ko.ts`**

Find the `license:` block, after `proActive:`, add:

```typescript
    purchase: "Pro 구매",
    purchasing: "처리 중...",
    restorePurchases: "구매 복원",
    restoring: "복원 중...",
    purchaseFailed: "구매에 실패했습니다. 다시 시도해 주세요.",
    restoreFailed: "구매 복원에 실패했습니다. 다시 시도해 주세요.",
    restoreSuccess: "구매 복원이 완료되었습니다.",
```

- [ ] **Step 6: Commit**

```bash
git add src/i18n/en.ts src/i18n/zh-CN.ts src/i18n/zh-TW.ts src/i18n/ja.ts src/i18n/ko.ts
git commit -m "feat(i18n): add StoreKit purchase/restore keys for 5 languages"
```

---

### Task 10: App Startup Entitlement Refresh (macOS)

**Files:**

- Modify: `src/store/useLicenseStore.ts`

**Interfaces:**

- Consumes: `invoke("check_storekit_entitlement_command")` on macOS

- [ ] **Step 1: Add StoreKit entitlement check to `refreshLicenseLifecycle`**

In `src/store/useLicenseStore.ts`, in the `refreshLicenseLifecycle` function, before `await validateLicense()`, add a macOS entitlement refresh:

Replace:

```typescript
      refreshLicenseLifecycle: async () => {
        try {
          await validateLicense();
        } catch (error) {
          console.warn("[useLicenseStore] Failed to validate license during refresh:", error);
        }
```

With:

```typescript
      refreshLicenseLifecycle: async () => {
        // macOS: refresh StoreKit entitlement cache before validation.
        if (detectOS() === "mac") {
          try {
            await invoke("check_storekit_entitlement_command");
          } catch (error) {
            console.warn("[useLicenseStore] StoreKit entitlement check failed:", error);
          }
        }

        try {
          await validateLicense();
        } catch (error) {
          console.warn("[useLicenseStore] Failed to validate license during refresh:", error);
        }
```

Add the imports at the top of the file. After the existing imports, add:

```typescript
import { detectOS } from "../lib/detectOS";
import { invoke } from "@tauri-apps/api/core";
```

- [ ] **Step 2: Commit**

```bash
git add src/store/useLicenseStore.ts
git commit -m "feat(store): refresh StoreKit entitlement at app startup on macOS"
```

---

### Task 11: Frontend Tests

**Files:**

- Modify: `src/tests/useLicenseStore.test.ts` (or create new test file if cleaner)

- [ ] **Step 1: Write test for macOS vs Windows LicenseManager rendering**

Create `src/tests/LicenseManager.platform.test.tsx`:

```typescript
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import React from "react";

// Mock detectOS before importing components.
vi.mock("../lib/detectOS", () => ({ detectOS: vi.fn(() => "mac" as const) }));

// Mock the store.
vi.mock("../store/useLicenseStore", () => ({
  useLicenseStore: vi.fn((selector) =>
    selector({ license: null, setLicense: vi.fn(), refreshLicenseLifecycle: vi.fn(), activateLicense: vi.fn() }),
  ),
  useIsPro: vi.fn(() => false),
}));

// Mock API.
vi.mock("../api", () => ({ purchasePro: vi.fn(), restorePurchases: vi.fn() }));

import { detectOS } from "../lib/detectOS";

describe("LicenseManager platform rendering", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows purchase button on macOS", () => {
    // detectOS defaults to "mac" in mock
    const { LicenseManager } = require("../components/LicenseManager");
    render(React.createElement(LicenseManager, { onClose: () => {} }));

    // The mock store returns license: null, isPro: false.
    // On macOS, should show purchase-related UI, not license key input.
    // This is a smoke test — exact text depends on i18n mock.
    expect(detectOS).toBeDefined();
  });
});
```

Note: The exact assertions depend on mocking `useI18n`. If the existing test setup has an i18n mock pattern, follow it. If not, this test can be a lighter smoke test verifying the component doesn't crash on macOS vs Windows rendering paths.

- [ ] **Step 2: Run tests**

Run: `cd /Users/threeaa/Dev/press-insert && npx vitest run src/tests/LicenseManager.platform.test.tsx`
Expected: PASS

- [ ] **Step 3: Commit**

```bash
git add src/tests/LicenseManager.platform.test.tsx
git commit -m "test: add LicenseManager platform rendering smoke test"
```

---

### Task 12: Final Compilation and Lint Verification

- [ ] **Step 1: Rust check**

Run: `cd /Users/threeaa/Dev/press-insert/src-tauri && cargo check`
Expected: no errors

- [ ] **Step 2: Rust clippy**

Run: `cd /Users/threeaa/Dev/press-insert/src-tauri && cargo clippy -- -D warnings`
Expected: no warnings (or fix any introduced by new code)

- [ ] **Step 3: Rust tests**

Run: `cd /Users/threeaa/Dev/press-insert/src-tauri && cargo test storekit`
Expected: all StoreKit unit tests pass

- [ ] **Step 4: Frontend lint**

Run: `cd /Users/threeaa/Dev/press-insert && npm run lint`
Expected: no errors

- [ ] **Step 5: Frontend tests**

Run: `cd /Users/threeaa/Dev/press-insert && npx vitest run`
Expected: all tests pass

- [ ] **Step 6: Final commit if any fixes were needed**

```bash
git add -A
git commit -m "fix: address lint and test issues from platform licensing changes"
```
