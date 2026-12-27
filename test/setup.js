/**
 * Test setup file for Vitest
 * Provides global mocks and configuration for the CodeXomics test suite
 */

import { vi } from 'vitest';

// Ensure matchMedia is available in jsdom without polluting Node-environment tests.
if (typeof window !== 'undefined' && !window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation(query => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}
