import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import ModalTemplate, { ModalButton } from '../components/modals/ModalTemplate';

describe('ModalButton', () => {
  it('uses centered row layout for icon + label content', () => {
    render(
      <ModalButton>
        <svg data-testid="icon" aria-hidden="true" />
        <span>Add</span>
      </ModalButton>
    );

    const button = screen.getByRole('button', { name: 'Add' });

    expect(button.className).toContain('inline-flex');
    expect(button.className).toContain('items-center');
    expect(button.className).toContain('justify-center');
    expect(button.className).toContain('gap-2');
  });
});

describe('ModalTemplate shortcuts', () => {
  it('focuses dialog container on open when no autofocus target exists', () => {
    render(
      <ModalTemplate
        isOpen
        onClose={() => { }}
        title="Focus Root Modal"
      >
        <p>Body</p>
      </ModalTemplate>
    );

    expect(screen.getByRole('dialog', { name: 'Focus Root Modal' })).toHaveFocus();
  });

  it('focuses autofocus input on open when available', () => {
    render(
      <ModalTemplate
        isOpen
        onClose={() => { }}
        title="Focus Input Modal"
      >
        <input aria-label="Name" autoFocus />
      </ModalTemplate>
    );

    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveFocus();
  });

  it('does not close modal on Enter without modifiers', () => {
    const onClose = vi.fn();

    render(
      <ModalTemplate
        isOpen
        onClose={onClose}
        title="No Close On Enter Modal"
      >
        <p>Body</p>
      </ModalTemplate>
    );

    fireEvent.keyDown(screen.getByRole('dialog', { name: 'No Close On Enter Modal' }), {
      key: 'Enter',
    });

    expect(onClose).not.toHaveBeenCalled();
  });

  it('does not trigger confirm shortcut on Enter without modifiers', () => {
    const onConfirmShortcut = vi.fn();

    render(
      <ModalTemplate
        isOpen
        onClose={() => { }}
        title="Plain Enter Modal"
        onConfirmShortcut={onConfirmShortcut}
      >
        <input aria-label="Any input" />
      </ModalTemplate>
    );

    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Plain Enter Modal' }), {
      key: 'Enter',
    });

    expect(onConfirmShortcut).not.toHaveBeenCalled();
  });

  it('triggers confirm shortcut on Ctrl+Enter', () => {
    const onConfirmShortcut = vi.fn();

    render(
      <ModalTemplate
        isOpen
        onClose={() => { }}
        title="Shortcut Modal"
        onConfirmShortcut={onConfirmShortcut}
      >
        <input aria-label="Any input" />
      </ModalTemplate>
    );

    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Shortcut Modal' }), {
      key: 'Enter',
      ctrlKey: true,
    });

    expect(onConfirmShortcut).toHaveBeenCalledTimes(1);
  });

  it('does not trigger confirm shortcut when disabled', () => {
    const onConfirmShortcut = vi.fn();

    render(
      <ModalTemplate
        isOpen
        onClose={() => { }}
        title="Disabled Shortcut Modal"
        onConfirmShortcut={onConfirmShortcut}
        isConfirmShortcutDisabled
      >
        <input aria-label="Any input" />
      </ModalTemplate>
    );

    fireEvent.keyDown(screen.getByRole('dialog', { name: 'Disabled Shortcut Modal' }), {
      key: 'Enter',
      ctrlKey: true,
    });

    expect(onConfirmShortcut).not.toHaveBeenCalled();
  });
});
