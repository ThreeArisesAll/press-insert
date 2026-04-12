import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MoreContentIndicator, TopContentIndicator } from '../components/ScrollEdgeIndicators';

class ResizeObserverMock {
  observe = vi.fn();
  disconnect = vi.fn();
}

const createScrollContainer = (initialScrollTop = 0) => {
  const scrollContainer = document.createElement('div');
  let scrollTop = initialScrollTop;

  Object.defineProperty(scrollContainer, 'scrollTop', {
    get: () => scrollTop,
    set: (value: number) => {
      scrollTop = value;
    },
    configurable: true,
  });
  Object.defineProperty(scrollContainer, 'scrollHeight', {
    value: 400,
    configurable: true,
  });
  Object.defineProperty(scrollContainer, 'clientHeight', {
    value: 100,
    configurable: true,
  });

  return {
    scrollContainer,
    setScrollTop: (value: number) => {
      scrollTop = value;
    },
  };
};

describe('TopContentIndicator', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', ResizeObserverMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('should be hidden when list is at top', () => {
    const { scrollContainer } = createScrollContainer(0);
    render(
      <TopContentIndicator
        scrollContainer={scrollContainer}
        isEmpty={false}
      />
    );

    expect(screen.queryByTestId('top-content-indicator')).not.toBeInTheDocument();
  });

  it('should show after scrolling down', async () => {
    const { scrollContainer, setScrollTop } = createScrollContainer(0);
    render(
      <TopContentIndicator
        scrollContainer={scrollContainer}
        isEmpty={false}
      />
    );

    setScrollTop(24);
    fireEvent.scroll(scrollContainer);

    await waitFor(() => {
      expect(screen.getByTestId('top-content-indicator')).toBeInTheDocument();
    });
    expect(screen.getByTestId('top-content-indicator').className).toContain('z-[90]');
  });

  it('should remain hidden for empty list', async () => {
    const { scrollContainer, setScrollTop } = createScrollContainer(24);
    render(
      <TopContentIndicator
        scrollContainer={scrollContainer}
        isEmpty={true}
      />
    );

    setScrollTop(36);
    fireEvent.scroll(scrollContainer);

    await waitFor(() => {
      expect(screen.queryByTestId('top-content-indicator')).not.toBeInTheDocument();
    });
  });
});

describe('MoreContentIndicator', () => {
  beforeEach(() => {
    vi.stubGlobal('ResizeObserver', ResizeObserverMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('shows bottom gradient with explicit layer class when more content exists', async () => {
    const { scrollContainer } = createScrollContainer(0);
    render(
      <MoreContentIndicator
        scrollContainer={scrollContainer}
        isEmpty={false}
      />
    );

    await waitFor(() => {
      expect(screen.getByTestId('more-content-indicator')).toBeInTheDocument();
    });

    const indicator = screen.getByTestId('more-content-indicator');
    expect(indicator.className).toContain('z-[90]');
    expect(indicator.className).toContain('pointer-events-none');
  });

  it('hides bottom gradient when list is already at bottom', () => {
    const { scrollContainer } = createScrollContainer(300);
    render(
      <MoreContentIndicator
        scrollContainer={scrollContainer}
        isEmpty={false}
      />
    );

    expect(screen.queryByTestId('more-content-indicator')).not.toBeInTheDocument();
  });
});
