import { act } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useProjectedDropPlacementStore } from '../store/useProjectedDropPlacementStore';

describe('useProjectedDropPlacementStore', () => {
  beforeEach(() => {
    act(() => {
      useProjectedDropPlacementStore.getState().clearAllProjectedDropPlacements();
    });
  });

  it('sets and reads projected drop placement by library id', () => {
    act(() => {
      useProjectedDropPlacementStore.getState().setProjectedDropPlacement(10, {
        activeSortableId: 'content-5',
        insertionIndex: 2,
      });
    });

    expect(useProjectedDropPlacementStore.getState().getProjectedDropPlacement(10)).toEqual({
      activeSortableId: 'content-5',
      insertionIndex: 2,
    });
  });

  it('does not update state when setting an identical placement', () => {
    act(() => {
      useProjectedDropPlacementStore.getState().setProjectedDropPlacement(10, {
        activeSortableId: 'content-5',
        insertionIndex: 2,
      });
    });
    const previousPlacements = useProjectedDropPlacementStore.getState().placements;

    act(() => {
      useProjectedDropPlacementStore.getState().setProjectedDropPlacement(10, {
        activeSortableId: 'content-5',
        insertionIndex: 2,
      });
    });

    expect(useProjectedDropPlacementStore.getState().placements).toBe(previousPlacements);
  });

  it('clears only target library placement and returns null for absent ids', () => {
    act(() => {
      const store = useProjectedDropPlacementStore.getState();
      store.setProjectedDropPlacement(10, {
        activeSortableId: 'content-5',
        insertionIndex: 2,
      });
      store.setProjectedDropPlacement(11, {
        activeSortableId: 'content-9',
        insertionIndex: 1,
      });
      store.clearProjectedDropPlacement(999);
      store.clearProjectedDropPlacement(10);
    });

    expect(useProjectedDropPlacementStore.getState().getProjectedDropPlacement(10)).toBeNull();
    expect(useProjectedDropPlacementStore.getState().getProjectedDropPlacement(11)).toEqual({
      activeSortableId: 'content-9',
      insertionIndex: 1,
    });
  });

  it('clears all projected placements', () => {
    act(() => {
      const store = useProjectedDropPlacementStore.getState();
      store.setProjectedDropPlacement(10, {
        activeSortableId: 'content-5',
        insertionIndex: 2,
      });
      store.setProjectedDropPlacement(11, {
        activeSortableId: 'content-9',
        insertionIndex: 1,
      });
      store.clearAllProjectedDropPlacements();
    });

    expect(useProjectedDropPlacementStore.getState().placements).toEqual({});
  });
});

