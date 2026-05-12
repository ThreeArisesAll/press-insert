/**
 * Vitest type declarations
 * Extends global types for the testing environment
 */

import type { Mock } from "vitest";
import "@testing-library/jest-dom";

declare global {
  // Custom mock function for Tauri invoke calls
  var mockInvoke: Mock;
}

export {};
