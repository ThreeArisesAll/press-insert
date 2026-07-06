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

export async function getMachineCode(): Promise<string> {
  return invoke<string>("get_machine_code_command");
}

export async function checkIsPro(): Promise<boolean> {
  return invoke<boolean>("check_is_premium_command");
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
