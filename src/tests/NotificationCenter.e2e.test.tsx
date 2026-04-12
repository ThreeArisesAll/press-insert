import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NotificationCenter } from '../components/NotificationCenter';
import { useNotificationStore } from '../store/useNotificationStore';

describe('NotificationCenter e2e flow', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    act(() => {
      useNotificationStore.getState().clear();
    });
  });

  afterEach(() => {
    act(() => {
      useNotificationStore.getState().clear();
    });
    vi.runOnlyPendingTimers();
    vi.useRealTimers();
  });

  it('renders notification from store and supports manual dismiss', () => {
    render(<NotificationCenter />);

    act(() => {
      useNotificationStore.getState().enqueue({
        type: 'error',
        message: 'Failed to move content: db locked',
        autoDismissMs: null,
      });
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Failed to move content: db locked');

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notification' }));

    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('auto dismisses after timeout', () => {
    render(<NotificationCenter />);

    act(() => {
      useNotificationStore.getState().enqueue({
        type: 'info',
        message: 'Manual paste required',
        autoDismissMs: 1000,
      });
    });

    expect(screen.getByRole('status')).toHaveTextContent('Manual paste required');

    act(() => {
      vi.advanceTimersByTime(1000);
    });

    expect(screen.queryByRole('status')).toBeNull();
  });
});

