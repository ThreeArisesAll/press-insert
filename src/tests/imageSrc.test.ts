import { beforeEach, describe, expect, it, vi } from 'vitest';
import { convertFileSrc } from '@tauri-apps/api/core';
import { clearImageSrcCache, resolveImageSrc } from '../utils/imageSrc';

vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: vi.fn(),
}));

const convertFileSrcMock = vi.mocked(convertFileSrc);

describe('resolveImageSrc', () => {
  beforeEach(() => {
    clearImageSrcCache();
    convertFileSrcMock.mockReset();
  });

  it('returns original value for pre-resolved URL schemes', () => {
    const dataUrl = 'data:image/png;base64,abc';
    expect(resolveImageSrc(dataUrl)).toBe(dataUrl);
    expect(convertFileSrcMock).not.toHaveBeenCalled();
  });

  it('caches converted local file paths to keep src stable across re-renders', () => {
    let callCount = 0;
    convertFileSrcMock.mockImplementation((path: string) => {
      callCount += 1;
      return `asset://localhost/${encodeURIComponent(path)}?v=${callCount}`;
    });

    const path = 'C:\\Users\\Steven\\AppData\\Roaming\\press-insert\\content_images\\a.png';
    const first = resolveImageSrc(path);
    const second = resolveImageSrc(path);

    expect(first).toBe(second);
    expect(convertFileSrcMock).toHaveBeenCalledTimes(1);
  });

  it('returns original path in non-tauri environment', () => {
    const originalTauri = (window as Window & { __TAURI__?: unknown }).__TAURI__;
    delete (window as Window & { __TAURI__?: unknown }).__TAURI__;

    try {
      const path = 'C:\\tmp\\preview.png';
      expect(resolveImageSrc(path)).toBe(path);
      expect(convertFileSrcMock).not.toHaveBeenCalled();
    } finally {
      (window as Window & { __TAURI__?: unknown }).__TAURI__ = originalTauri;
    }
  });
});
