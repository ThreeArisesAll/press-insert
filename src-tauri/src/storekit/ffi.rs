//! Safe Rust wrappers around the Swift StoreKit bridge FFI.

use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_int};

use parking_lot::Mutex;
use tokio::sync::oneshot;

use super::STOREKIT_PRODUCT_ID;

/// Product info returned from StoreKit.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProductInfo {
    pub id: String,
    pub display_name: String,
    pub price: String,
}

/// Result of a purchase attempt.
#[derive(Debug, Clone)]
pub struct PurchaseOutcome {
    pub success: bool,
    pub error: Option<String>,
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

// Global slot for the purchase callback's oneshot sender.
// Mutex<Option<Sender>> allows repeated purchases (OnceLock doesn't).
static PURCHASE_SENDER: Mutex<Option<oneshot::Sender<PurchaseOutcome>>> = Mutex::new(None);

/// C callback invoked by the Swift bridge when a purchase completes.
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

    let mut guard = PURCHASE_SENDER.lock();
    if let Some(sender) = guard.take() {
        let _ = sender.send(outcome);
    }
}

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

    match rx.await {
        Ok(outcome) => Ok(outcome),
        Err(_) => Err("Purchase callback dropped".to_string()),
    }
}
