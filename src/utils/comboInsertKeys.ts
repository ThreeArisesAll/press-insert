/**
 * Combo Insert Key Utilities
 *
 * Constants and helper functions for keyboard keys used in combo insert mode.
 */

// ============================================================================
// Constants
// ============================================================================

/** Combo insert mode activation key (main keyboard) */
export const COMBO_ACTIVATION_KEY = "-";

/** Combo insert mode activation key (numpad) */
export const COMBO_ACTIVATION_KEY_NUMPAD = "Subtract";

/** Combo insert separator key (main keyboard) */
export const COMBO_SEPARATOR_KEY = "+";

/** Combo insert separator key (numpad) */
export const COMBO_SEPARATOR_KEY_NUMPAD = "Add";

/** Combo insert separator key (alternative, for keyboards without a dedicated `+`) */
export const COMBO_SEPARATOR_KEY_ALT = ",";

// ============================================================================
// Helper Functions
// ============================================================================

/**
 * Check if a key activates combo insert mode
 */
export function isComboActivationKey(key: string): boolean {
  return key === COMBO_ACTIVATION_KEY || key === COMBO_ACTIVATION_KEY_NUMPAD;
}

/**
 * Check if a key acts as a separator in combo insert mode
 * Separator key (+ or ,) confirms current ID and allows entering the next ID
 */
export function isComboSeparatorKey(key: string): boolean {
  return key === COMBO_SEPARATOR_KEY || key === COMBO_SEPARATOR_KEY_NUMPAD || key === COMBO_SEPARATOR_KEY_ALT;
}

/**
 * Check if a key is the plus key (for adding more items in assemble mode)
 */
export function isPlusKey(key: string): boolean {
  return key === COMBO_SEPARATOR_KEY || key === COMBO_SEPARATOR_KEY_NUMPAD || key === COMBO_SEPARATOR_KEY_ALT;
}
