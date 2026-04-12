import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act, fireEvent } from '@testing-library/react';
import { DndContext, useDndMonitor } from '@dnd-kit/core';
import { LibraryList, type Library as LibraryListItem } from '../components/LibraryList';

let latestMonitorCallbacks: Record<string, ((event: unknown) => void) | undefined> | null = null;

vi.mock('@dnd-kit/core', async () => {
  const actual = await vi.importActual<typeof import('@dnd-kit/core')>('@dnd-kit/core');
  return {
    ...actual,
    useDndMonitor: vi.fn((callbacks) => {
      latestMonitorCallbacks = callbacks as Record<string, ((event: unknown) => void) | undefined>;
    }),
  };
});

describe('LibraryList drag cancel cleanup', () => {
  const libraries: LibraryListItem[] = [
    { id: '1', name: 'Source', contentCount: 10 },
    { id: '2', name: 'Target', contentCount: 8 },
    { id: '3', name: 'Other', contentCount: 6 },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    latestMonitorCallbacks = null;
    vi.mocked(useDndMonitor).mockImplementation((callbacks) => {
      latestMonitorCallbacks = callbacks as Record<string, ((event: unknown) => void) | undefined>;
    });
  });

  it('highlights only hovered target library and clears on drag cancel', () => {
    render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    expect(latestMonitorCallbacks?.onDragStart).toBeDefined();
    expect(latestMonitorCallbacks?.onDragCancel).toBeDefined();

    act(() => {
      latestMonitorCallbacks?.onDragStart?.({
        active: {
          data: {
            current: {
              type: 'content',
              libraryId: 1,
            },
          },
        },
      });
    });

    const targetZoneAfterStart = document.querySelector('[data-library-zone="2"]');
    const otherZoneAfterStart = document.querySelector('[data-library-zone="3"]');
    expect(targetZoneAfterStart?.className).not.toContain('droppable-zone--can-drop');
    expect(otherZoneAfterStart?.className).not.toContain('droppable-zone--can-drop');

    act(() => {
      latestMonitorCallbacks?.onDragMove?.({
        active: {
          data: {
            current: {
              type: 'content',
              libraryId: 1,
            },
          },
        },
        over: {
          id: 'library-2',
        },
      });
    });

    const targetZoneAfterMove = document.querySelector('[data-library-zone="2"]');
    const otherZoneAfterMove = document.querySelector('[data-library-zone="3"]');
    expect(targetZoneAfterMove?.className).toContain('droppable-zone--can-drop');
    expect(otherZoneAfterMove?.className).not.toContain('droppable-zone--can-drop');

    act(() => {
      latestMonitorCallbacks?.onDragCancel?.({});
    });

    const targetZoneAfterCancel = document.querySelector('[data-library-zone="2"]');
    expect(targetZoneAfterCancel?.className).not.toContain('droppable-zone--can-drop');
  });

  it('keeps library tab strip vertical overflow hidden during drag', () => {
    const { container } = render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    const strip = container.querySelector('.overflow-x-auto');
    expect(strip?.className).toContain('overflow-y-hidden');
    expect(strip?.className).toContain('scrollbar-hide');
  });

  it('maps mouse wheel to horizontal scrolling without requiring shift', () => {
    const { container } = render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    const strip = container.querySelector('.overflow-x-auto') as HTMLDivElement;
    expect(strip).toBeTruthy();

    Object.defineProperty(strip, 'scrollWidth', {
      configurable: true,
      value: 600,
    });
    Object.defineProperty(strip, 'clientWidth', {
      configurable: true,
      value: 200,
    });

    let currentScrollLeft = 0;
    Object.defineProperty(strip, 'scrollLeft', {
      configurable: true,
      get: () => currentScrollLeft,
      set: (value: number) => {
        currentScrollLeft = value;
      },
    });

    const wheelEvent = new WheelEvent('wheel', {
      bubbles: true,
      cancelable: true,
      deltaY: 120,
    });

    strip.dispatchEvent(wheelEvent);
    fireEvent.wheel(strip, { deltaY: 0, deltaX: 40 });

    expect(currentScrollLeft).toBe(160);
    expect(wheelEvent.defaultPrevented).toBe(true);
  });

  it('shows edge fades only when strip overflows and updates with scroll position', () => {
    const { container } = render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    const strip = container.querySelector('.overflow-x-auto') as HTMLDivElement;
    expect(strip).toBeTruthy();

    Object.defineProperty(strip, 'scrollWidth', {
      configurable: true,
      value: 600,
    });
    Object.defineProperty(strip, 'clientWidth', {
      configurable: true,
      value: 200,
    });

    let currentScrollLeft = 0;
    Object.defineProperty(strip, 'scrollLeft', {
      configurable: true,
      get: () => currentScrollLeft,
      set: (value: number) => {
        currentScrollLeft = value;
      },
    });

    fireEvent.scroll(strip);
    expect(strip.style.maskImage).toContain('black 0px');
    expect(strip.style.maskImage).toContain('transparent 100%');

    currentScrollLeft = 120;
    fireEvent.scroll(strip);
    expect(strip.style.maskImage).toContain('transparent 0px');
    expect(strip.style.maskImage).toContain('black calc(100% - 32px)');

    currentScrollLeft = 400;
    fireEvent.scroll(strip);
    expect(strip.style.maskImage).toContain('transparent 0px');
    expect(strip.style.maskImage).toContain('black 100%');
  });

  it('keeps edge fades hidden when strip does not overflow', () => {
    const { container } = render(
      <DndContext onDragEnd={vi.fn()}>
        <LibraryList
          libraries={libraries}
          selectedLibraryId="1"
          onSelectLibrary={vi.fn()}
          onReorder={vi.fn()}
        />
      </DndContext>
    );

    const strip = container.querySelector('.overflow-x-auto') as HTMLDivElement;

    Object.defineProperty(strip, 'scrollWidth', {
      configurable: true,
      value: 200,
    });
    Object.defineProperty(strip, 'clientWidth', {
      configurable: true,
      value: 200,
    });
    Object.defineProperty(strip, 'scrollLeft', {
      configurable: true,
      value: 0,
      writable: true,
    });

    fireEvent.scroll(strip);
    expect(strip.style.maskImage).toBeFalsy();
  });
});
