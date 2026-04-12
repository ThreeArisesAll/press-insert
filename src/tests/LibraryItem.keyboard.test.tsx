import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { LibraryItem } from '../components/LibraryItem';

describe('LibraryItem keyboard behavior', () => {
  it('does not trigger selection on left/right arrow keys', () => {
    const onSelect = vi.fn();

    render(
      <LibraryItem
        id="1"
        name="Library A"
        contentCount={3}
        isSelected
        onSelect={onSelect}
      />
    );

    const tab = screen.getByRole('tab');
    tab.focus();

    fireEvent.keyDown(tab, { key: 'ArrowRight' });
    fireEvent.keyDown(tab, { key: 'ArrowLeft' });

    expect(onSelect).not.toHaveBeenCalled();
  });

  it('triggers selection on Enter and Space', () => {
    const onSelect = vi.fn();

    render(
      <LibraryItem
        id="1"
        name="Library A"
        contentCount={3}
        isSelected
        onSelect={onSelect}
      />
    );

    const tab = screen.getByRole('tab');

    fireEvent.keyDown(tab, { key: 'Enter' });
    fireEvent.keyDown(tab, { key: ' ' });

    expect(onSelect).toHaveBeenCalledTimes(2);
  });
});
