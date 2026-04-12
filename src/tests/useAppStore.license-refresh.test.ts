import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppStore } from '../store/useAppStore';
import { licenseApi, type LicenseInfo } from '../api/license';
import type { License } from '../types';

vi.mock('../api/license', () => {
  return {
    licenseApi: {
      validateLicense: vi.fn(),
      getLicenseInfo: vi.fn(),
      activateLicense: vi.fn(),
      getMachineCode: vi.fn(),
      checkIsPremium: vi.fn(),
    },
  };
});

function createLicense(overrides?: Partial<License>): License {
  return {
    id: 1,
    license_key: 'ABCD1234EFGH5678IJKL9012',
    machine_code: 'machine-123',
    instance_id: 'instance-123',
    activated_at: 1_700_000_000,
    last_validated_at: 1_700_000_000,
    validation_status: 'active',
    deactivated_at: null,
    deactivation_pending_sync: false,
    deactivation_sync_attempts: 0,
    last_deactivation_sync_error: null,
    is_active: true,
    ...overrides,
  };
}

function createLicenseInfo(overrides?: Partial<LicenseInfo>): LicenseInfo {
  return {
    is_active: true,
    is_premium: true,
    license_key: 'ABCD1234EFGH5678IJKL9012',
    machine_code: 'machine-123',
    activated_at: 1_700_000_000,
    last_validated_at: 1_700_000_001,
    validation_status: 'active',
    instance_id: 'instance-123',
    deactivated_at: null,
    deactivation_pending_sync: false,
    deactivation_sync_attempts: 0,
    last_deactivation_sync_error: null,
    ...overrides,
  };
}

describe('useAppStore refreshLicenseLifecycle', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    useAppStore.setState({
      license: createLicense(),
      isPremium: true,
    });
  });

  it('fails closed when getLicenseInfo fails', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => { });
    vi.mocked(licenseApi.validateLicense).mockResolvedValue({
      valid: true,
      error: null,
      license_key: null,
      activation_limit: null,
      usage_count: null,
      instance_count: null,
      instance_id: null,
    });
    vi.mocked(licenseApi.getLicenseInfo).mockRejectedValue(new Error('db unavailable'));

    await expect(useAppStore.getState().refreshLicenseLifecycle()).rejects.toThrow(
      'db unavailable'
    );

    const state = useAppStore.getState();
    expect(state.license).toBeNull();
    expect(state.isPremium).toBe(false);
    expect(consoleErrorSpy).toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it('updates state from license info even when online validation fails', async () => {
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => { });
    vi.mocked(licenseApi.validateLicense).mockRejectedValue(new Error('validation timeout'));
    vi.mocked(licenseApi.getLicenseInfo).mockResolvedValue(
      createLicenseInfo({
        validation_status: 'pending_deactivation_sync',
        deactivation_pending_sync: true,
        is_active: false,
        is_premium: false,
      })
    );

    await expect(useAppStore.getState().refreshLicenseLifecycle()).resolves.toBeUndefined();

    const state = useAppStore.getState();
    expect(state.license?.validation_status).toBe('pending_deactivation_sync');
    expect(state.license?.deactivation_pending_sync).toBe(true);
    expect(state.isPremium).toBe(false);
    expect(consoleWarnSpy).toHaveBeenCalled();
    consoleWarnSpy.mockRestore();
  });
});
