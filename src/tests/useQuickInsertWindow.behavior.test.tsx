import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useQuickInsertWindow } from '../hooks/useQuickInsertWindow';

const mockListen = vi.fn();
const mockInvoke = vi.fn();

vi.mock('@tauri-apps/api/event', () => ({
  listen: (...args: unknown[]) => mockListen(...args),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));

describe('useQuickInsertWindow behavior', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();

    mockListen.mockResolvedValue(() => { });
    mockInvoke.mockImplementation((command) => {
      if (command === 'show_insert_window') {
        return Promise.resolve({
          window_title: 'Editor',
          process_name: 'editor.exe',
          window_handle: '0x001',
          focus_handle: '0x002',
        });
      }
      if (command === 'copy_and_paste_content') {
        return Promise.resolve({
          success: true,
          message: 'ok',
          needs_manual_paste: false,
        });
      }
      return Promise.resolve(true);
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('showWindow transitions to visible and fires callback with previous window info', async () => {
    const onWindowShown = vi.fn();
    const { result } = renderHook(() => useQuickInsertWindow({ onWindowShown }));

    await act(async () => {
      await result.current.showWindow();
    });

    expect(result.current.state).toBe('showing');

    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
    });

    expect(result.current.state).toBe('visible');
    expect(result.current.previousWindow).toEqual({
      window_title: 'Editor',
      process_name: 'editor.exe',
      window_handle: '0x001',
      focus_handle: '0x002',
    });
    expect(onWindowShown).toHaveBeenCalledWith({
      window_title: 'Editor',
      process_name: 'editor.exe',
      window_handle: '0x001',
      focus_handle: '0x002',
    });
  });

  it('hideWindow transitions to hidden and clears foreground window', async () => {
    const onWindowHidden = vi.fn();
    const { result } = renderHook(() => useQuickInsertWindow({ onWindowHidden }));

    await act(async () => {
      await result.current.showWindow();
    });
    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
    });
    expect(result.current.state).toBe('visible');

    await act(async () => {
      await result.current.hideWindow();
    });
    expect(result.current.state).toBe('hiding');

    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
    });

    expect(result.current.state).toBe('hidden');
    expect(result.current.foregroundWindow).toBeNull();
    expect(onWindowHidden).toHaveBeenCalledTimes(1);
  });

  it('copyAndPasteContent returns manual paste result when backend throws', async () => {
    mockInvoke.mockImplementation((command) => {
      if (command === 'show_insert_window') {
        return Promise.resolve({
          window_title: 'Editor',
          process_name: 'editor.exe',
          window_handle: '0x001',
          focus_handle: '0x002',
        });
      }
      if (command === 'copy_and_paste_content') {
        return Promise.reject(new Error('native paste failed'));
      }
      return Promise.resolve(true);
    });
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => { });
    const { result } = renderHook(() => useQuickInsertWindow());

    let response:
      | { success: boolean; message: string; needs_manual_paste: boolean }
      | undefined;
    await act(async () => {
      response = await result.current.copyAndPasteContent(88);
    });

    expect(response).toEqual({
      success: false,
      message: 'Copy failed: native paste failed',
      needs_manual_paste: true,
    });
    expect(result.current.isProcessing).toBe(false);
    expect(consoleErrorSpy).toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });

  it('forwards manual paste fallback result to onContentInserted when backend throws', async () => {
    mockInvoke.mockImplementation((command) => {
      if (command === 'copy_and_paste_content') {
        return Promise.reject(new Error('native paste failed'));
      }
      return Promise.resolve(true);
    });
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => { });
    const onContentInserted = vi.fn();
    const { result } = renderHook(() => useQuickInsertWindow({ onContentInserted }));

    await act(async () => {
      await result.current.copyAndPasteContent(88);
    });

    expect(onContentInserted).toHaveBeenCalledWith({
      success: false,
      message: 'Copy failed: native paste failed',
      needs_manual_paste: true,
    });
    consoleErrorSpy.mockRestore();
  });

  it('does not register listener or show window when disabled', async () => {
    const { result } = renderHook(() => useQuickInsertWindow({ enabled: false }));

    await act(async () => {
      await Promise.resolve();
      await result.current.showWindow();
    });

    expect(mockListen).not.toHaveBeenCalled();
    expect(mockInvoke).not.toHaveBeenCalled();
    expect(result.current.state).toBe('hidden');
  });

  it('insert-key listener triggers callback and shows window', async () => {
    const onInsertPressed = vi.fn();
    let insertHandler: (() => Promise<void>) | null = null;

    mockListen.mockImplementation(async (_eventName, cb) => {
      insertHandler = cb;
      return () => { };
    });

    const { result } = renderHook(() => useQuickInsertWindow({ onInsertPressed }));

    await act(async () => {
      await Promise.resolve();
    });

    expect(insertHandler).not.toBeNull();

    await act(async () => {
      await insertHandler?.();
    });
    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
    });

    expect(onInsertPressed).toHaveBeenCalledTimes(1);
    expect(mockInvoke).toHaveBeenCalledWith('show_insert_window');
    expect(result.current.state).toBe('visible');
  });

  it('retries insert-key listener registration after transient failure', async () => {
    const onInsertPressed = vi.fn();
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => { });
    let insertHandler: (() => Promise<void>) | null = null;

    mockListen
      .mockRejectedValueOnce(new Error('bridge not ready'))
      .mockImplementationOnce(async (_eventName, cb) => {
        insertHandler = cb;
        return () => { };
      });

    const { result } = renderHook(() => useQuickInsertWindow({ onInsertPressed }));

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockListen).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(1000);
      await Promise.resolve();
    });

    expect(mockListen).toHaveBeenCalledTimes(2);
    expect(insertHandler).not.toBeNull();

    await act(async () => {
      await insertHandler?.();
    });
    await act(async () => {
      vi.advanceTimersByTime(300);
      await Promise.resolve();
    });

    expect(onInsertPressed).toHaveBeenCalledTimes(1);
    expect(mockInvoke).toHaveBeenCalledWith('show_insert_window');
    expect(result.current.state).toBe('visible');
    expect(consoleErrorSpy).toHaveBeenCalled();
    consoleErrorSpy.mockRestore();
  });
});
