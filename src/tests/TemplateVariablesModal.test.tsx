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

  it('accepts detached results with whitespace-only values - they are trimmed to empty strings', async () => {
    act(() => {
      useTemplateVariablesStore.getState().setDialogMode('detached');
    });
    // Whitespace-only values are now allowed - detached result is accepted directly
    vi.mocked(requestTemplateVariablesDetached).mockResolvedValueOnce({
      tone: '  Formal  ',
      name: '   ',
    });

    render(<TemplateVariablesModal />);

    const pending = useTemplateVariablesStore.getState().requestVariables(['tone', 'name']);

    // No fallback to inline - whitespace values are now valid
    expect(consoleErrorSpy).not.toHaveBeenCalled();
    // Dialog is not shown since detached resolved immediately
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    await expect(pending).resolves.toEqual({
      tone: 'Formal',
      name: '',
    });
  });
});
