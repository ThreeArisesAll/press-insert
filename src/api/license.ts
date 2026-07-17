/**
 * License API
 */

import { invoke } from "@tauri-apps/api/core";
import type { ActivationResult, LicenseValidationResult, LicenseInfo, PurchaseResult } from "../types";

export async function activateLicense(licenseKey: string): Promise<ActivationResult> {
  return invoke<ActivationResult>("activate_license_command", { licenseKey });
}

export async function validateLicense(): Promise<LicenseValidationResult> {
  return invoke<LicenseValidationResult>("validate_license_command");
}

export async function getLicenseInfo(): Promise<LicenseInfo> {
  return invoke<LicenseInfo>("get_license_info_command");
}

export async function purchasePro(): Promise<PurchaseResult> {
  return invoke<PurchaseResult>("purchase_pro_command");
}

export async function restorePurchases(): Promise<void> {
  return invoke<void>("restore_purchases_command");
}

/**
 * Dev-only: toggle premium entitlement for testing Free/Pro UX.
 * Only available in debug builds (tauri dev).
 */
export async function devTogglePremium(enabled: boolean): Promise<void> {
  return invoke<void>("dev_toggle_premium_command", { enabled });
}
