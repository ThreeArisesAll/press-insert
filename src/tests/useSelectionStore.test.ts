import { describe, it, expect, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useSelectionStore } from '../store/useSelectionStore';

describe('useSelectionStore', () => {
  beforeEach(() => {
    useSelectionStore.getState().clearSelection();
  });

  it('starts with empty selection', () => {
    const { result } = renderHook(() => useSelectionStore());
    expect(result.current.selectedContentIds.size).toBe(0);
  });

  it('adds content ID to selection', () => {
    const { result } = renderHook(() => useSelectionStore());
    act(() => {
      result.current.addToSelection(1);
    });
    expect(result.current.selectedContentIds.has(1)).toBe(true);
    expect(result.current.selectedContentIds.size).toBe(1);
  });

  it('toggles content ID in selection', () => {
    const { result } = renderHook(() => useSelectionStore());
    act(() => {
      result.current.toggleSelection(1);
    });
    expect(result.current.selectedContentIds.has(1)).toBe(true);
    act(() => {
      result.current.toggleSelection(1);
    });
    expect(result.current.selectedContentIds.has(1)).toBe(false);
  });

  it('clears all selected IDs', () => {
    const { result } = renderHook(() => useSelectionStore());
    act(() => {
      result.current.addToSelection(1);
      result.current.addToSelection(2);
      result.current.clearSelection();
    });
    expect(result.current.selectedContentIds.size).toBe(0);
  });

  it('returns true for isSelected when ID is in set', () => {
    const { result } = renderHook(() => useSelectionStore());
    act(() => {
      result.current.addToSelection(5);
    });
    expect(result.current.isSelected(5)).toBe(true);
    expect(result.current.isSelected(99)).toBe(false);
  });
});
