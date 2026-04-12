import { invoke } from '@tauri-apps/api/core';
import { Content } from '../types';

// ============================================================================
// Types
// ============================================================================

export interface CreateContentParams {
  library_id: number;
  content_type: 'text' | 'image' | 'video' | 'audio';
  text_value?: string;
  image_path?: string;
  video_path?: string;
  audio_path?: string;
  note_text?: string;
  note_image_path?: string;
}

export interface UpdateContentParams {
  id: number;
  text_value?: string;
  image_path?: string;
  video_path?: string;
  audio_path?: string;
  note_text?: string;
  note_image_path?: string;
  is_starred?: boolean;
  position?: number;
}

// ============================================================================
// API
// ============================================================================

export const contentApi = {
  async getByLibrary(libraryId: number): Promise<Content[]> {
    return invoke<Content[]>('get_contents', {
      libraryId,
    });
  },

  async create(params: CreateContentParams): Promise<Content> {
    return invoke<Content>('create_content', {
      input: {
        library_id: params.library_id,
        content_type: params.content_type,
        text_value: params.content_type === 'text' ? params.text_value ?? null : null,
        image_path: params.content_type === 'image' ? params.image_path ?? null : null,
        video_path: params.content_type === 'video' ? params.video_path ?? null : null,
        audio_path: params.content_type === 'audio' ? params.audio_path ?? null : null,
        note_text:
          (params.content_type === 'image'
            || params.content_type === 'video'
            || params.content_type === 'audio')
            ? params.note_text ?? null
            : null,
        note_image_path: params.content_type === 'text' ? params.note_image_path ?? null : null,
      },
    });
  },

  async update(params: UpdateContentParams): Promise<Content> {
    let latest = await invoke<Content>('get_content', { id: params.id });

    if (
      params.text_value !== undefined ||
      params.image_path !== undefined ||
      params.video_path !== undefined ||
      params.audio_path !== undefined ||
      params.note_text !== undefined ||
      params.note_image_path !== undefined
    ) {
      latest = await invoke<Content>('update_content', {
        input: {
          id: params.id,
          text_value: params.text_value ?? latest.text_value,
          image_path: params.image_path ?? latest.image_path,
          video_path: params.video_path ?? latest.video_path,
          audio_path: params.audio_path ?? latest.audio_path,
          note_text: params.note_text ?? latest.note_text,
          note_image_path: params.note_image_path ?? latest.note_image_path,
        },
      });
    }

    if (params.is_starred !== undefined) {
      latest = await invoke<Content>('update_content_starred', {
        input: {
          id: params.id,
          is_starred: params.is_starred,
        },
      });
    }

    if (params.position !== undefined) {
      await invoke<void>('update_content_position', {
        input: {
          id: params.id,
          position: params.position,
        },
      });
      latest = { ...latest, position: params.position };
    }

    return latest;
  },

  async delete(id: number): Promise<void> {
    await invoke<void>('delete_content', { id });
  },

  async move(
    contentId: number,
    fromLibraryId: number,
    toLibraryId: number,
    newPosition: number
  ): Promise<Content> {
    if (fromLibraryId === toLibraryId) {
      await invoke<void>('update_content_position', {
        input: {
          id: contentId,
          position: newPosition,
        },
      });
      return invoke<Content>('get_content', { id: contentId });
    }

    return invoke<Content>('move_content_to_library', {
      input: {
        content_id: contentId,
        new_library_id: toLibraryId,
      },
    });
  },

  async toggleStar(id: number): Promise<Content> {
    const content = await invoke<Content>('get_content', { id });
    return invoke<Content>('update_content_starred', {
      input: {
        id,
        is_starred: !content.is_starred,
      },
    });
  },

  async reorder(libraryId: number, contentIds: number[]): Promise<Content[]> {
    await Promise.all(
      contentIds.map((id, index) =>
        invoke<void>('update_content_position', {
          input: {
            id,
            position: index,
          },
        })
      )
    );

    return invoke<Content[]>('get_contents', { libraryId });
  },
};
