/**
 * License API
 *
 * Provides methods for license activation and validation.
 */

import { invoke } from '@tauri-apps/api/core';
import type {
  LicenseInfo,
  ActivationResult,
  LicenseValidationResult,
} from '../types';

export type { LicenseInfo, ActivationResult, LicenseValidationResult };

export const licenseApi = {
  getMachineCode(): Promise<string> {
    return invoke<string>('get_machine_code_command');
  },

  activateLicense(licenseKey: string): Promise<ActivationResult> {
    return invoke<ActivationResult>('activate_license_command', {
      licenseKey,
    });
  },

  validateLicense(): Promise<LicenseValidationResult> {
    return invoke<LicenseValidationResult>('validate_license_command');
  },

  checkIsPremium(): Promise<boolean> {
    return invoke<boolean>('check_is_premium_command');
  },

  getLicenseInfo(): Promise<LicenseInfo> {
    return invoke<LicenseInfo>('get_license_info_command');
  },
};
