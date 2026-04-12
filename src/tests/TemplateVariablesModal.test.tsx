import React from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TemplateVariablesModal } from '../components/modals/TemplateVariablesModal';
import { useModalStore } from '../store/useModalStore';
import { useTemplateVariablesStore } from '../store/useTemplateVariablesStore';
import { requestTemplateVariablesDetached } from '../utils/templateVariablesDetachedDialog';

vi.mock('../utils/templateVariablesDetachedDialog', () => ({
  requestTemplateVariablesDetached: vi.fn(),
}));

const resetTemplateVariablesStore = () => {
  useTemplateVariablesStore.setState({
    dialogMode: 'inline',
    activeDialogMode: null,
    isOpen: false,
    variables: [],
    values: {},
    recentValues: {},
    error: null,
    resolver: null,
  });
};

describe('TemplateVariablesModal', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    act(() => {
      useModalStore.getState().closeAllModals();
      resetTemplateVariablesStore();
    });
    vi.mocked(requestTemplateVariablesDetached).mockReset();
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => { });
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    act(() => {
      useModalStore.getState().closeAllModals();
      resetTemplateVariablesStore();
    });
  });

  it('preserves detached partial values when falling back to the inline modal', async () => {
    act(() => {
      useTemplateVariablesStore.getState().setDialogMode('detached');
    });
    vi.mocked(requestTemplateVariablesDetached).mockResolvedValueOnce({
      tone: '  Formal  ',
      name: '   ',
    });

    render(<TemplateVariablesModal />);

    const pending = useTemplateVariablesStore.getState().requestVariables(['tone', 'name']);

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Fill Template Variables' })).toBeInTheDocument();
    });

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      '[TemplateVariablesStore] Detached template variables window returned unresolved values, fallback to inline modal:',
      'Please provide a value for "name".',
    );
    expect(screen.getByRole('textbox', { name: 'tone' })).toHaveValue('Formal');
    expect(screen.getByRole('textbox', { name: 'name' })).toHaveValue('');
    expect(screen.getByRole('button', { name: 'Insert' })).toBeDisabled();

    act(() => {
      useTemplateVariablesStore.getState().cancel();
    });

    await expect(pending).resolves.toBeNull();
  });
});
