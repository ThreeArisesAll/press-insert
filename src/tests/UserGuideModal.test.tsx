import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { UserGuideModal } from '../components/UserGuideModal';

describe('UserGuideModal', () => {
  it('returns checked preference when closing', () => {
    const onClose = vi.fn();

    render(
      <UserGuideModal
        isOpen
        onClose={onClose}
      />
    );

    const checkbox = screen.getByRole('checkbox', {
      name: /don't show user guide on next startup/i,
    });
    fireEvent.click(checkbox);

    fireEvent.click(screen.getByLabelText('Close'));

    expect(onClose).toHaveBeenCalledWith(true);
  });

  it('uses default hide preference when opened', () => {
    const onClose = vi.fn();

    render(
      <UserGuideModal
        isOpen
        onClose={onClose}
        defaultHideOnStartup
      />
    );

    const checkbox = screen.getByRole('checkbox', {
      name: /don't show user guide on next startup/i,
    });
    expect(checkbox).toBeChecked();
  });
});
