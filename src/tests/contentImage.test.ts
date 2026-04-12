import { beforeEach, describe, expect, it, vi } from 'vitest';

const { invokeMock } = vi.hoisted(() => ({
  invokeMock: vi.fn(),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: invokeMock,
}));

import { revokeBlobUrl, saveContentImageFile } from '../utils/contentImage';

describe('contentImage utils', () => {
  beforeEach(() => {
    invokeMock.mockReset();
  });

  it('persists image file via save_content_image command', async () => {
    invokeMock.mockResolvedValue('C:\\Users\\test\\AppData\\content_images\\content_1.png');
    const file = new File([new Uint8Array([1, 2, 3])], 'demo.png', { type: 'image/png' });

    const imagePath = await saveContentImageFile(file);

    expect(imagePath).toContain('content_images');
    expect(invokeMock).toHaveBeenCalledWith('save_content_image', {
      input: {
        file_name: 'demo.png',
        bytes: [1, 2, 3],
      },
    });
  });

  it('revokes only blob URLs', () => {
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => { });

    revokeBlobUrl('blob:preview-url');
    revokeBlobUrl('C:\\path\\image.png');
    revokeBlobUrl(null);

    expect(revokeSpy).toHaveBeenCalledTimes(1);
    expect(revokeSpy).toHaveBeenCalledWith('blob:preview-url');

    revokeSpy.mockRestore();
  });
});
