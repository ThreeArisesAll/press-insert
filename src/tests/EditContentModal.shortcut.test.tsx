import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { invoke } from '@tauri-apps/api/core';
import { EditContentModal } from '../components/modals/EditContentModal';
import type { Content } from '../types';

const closeEditContentModal = vi.fn();
const updateContent = vi.fn();
const updateAppContent = vi.fn();

const mockTextContent: Content = {
  id: 7,
  display_id: 7,
  library_id: 1,
  content_type: 'text',
  text_value: 'hello',
  image_path: null,
  video_path: null,
  audio_path: null,
  note_text: null,
  note_image_path: null,
  is_starred: false,
  position: 7,
  created_at: 1,
  updated_at: 1,
};

const modalState = {
  isEditContentModalOpen: true,
  closeEditContentModal,
  editingContentId: 7,
};

const contentStoreState = {
  contents: [mockTextContent],
  updateContent,
};

const appStoreState = {
  updateContent: updateAppContent,
};

vi.mock('@tauri-apps/api/core', () => ({
  invoke: vi.fn(),
  convertFileSrc: (path: string) => path,
}));

vi.mock('../store', () => ({
  useModalStore: vi.fn(() => modalState),
  useContentStore: vi.fn((selector?: (state: typeof contentStoreState) => unknown) =>
    selector ? selector(contentStoreState) : contentStoreState
  ),
  useAppStore: vi.fn((selector?: (state: typeof appStoreState) => unknown) => (
    selector ? selector(appStoreState) : appStoreState
  )),
}));

describe('EditContentModal shortcuts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    modalState.isEditContentModalOpen = true;
    modalState.editingContentId = 7;
    contentStoreState.contents = [{ ...mockTextContent }];

    vi.mocked(invoke).mockResolvedValue({
      ...mockTextContent,
      text_value: 'updated',
      updated_at: 2,
    });
  });

  it('saves with Ctrl+Enter when Save is enabled', async () => {
    render(<EditContentModal />);

    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Edit Content' }), {
      key: 'Enter',
      ctrlKey: true,
    });

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith('update_content', expect.any(Object));
    });
    expect(closeEditContentModal).toHaveBeenCalledTimes(1);
  });
});
