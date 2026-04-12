import { act } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { requestTemplateVariablesDetached } from '../utils/templateVariablesDetachedDialog';
import { useTemplateVariablesStore } from '../store/useTemplateVariablesStore';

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

describe('useTemplateVariablesStore', () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    act(() => {
      resetTemplateVariablesStore();
    });
    vi.mocked(requestTemplateVariablesDetached).mockReset();
    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => { });
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    act(() => {
      resetTemplateVariablesStore();
    });
  });

  it('deduplicates variables and returns trimmed values on confirm', async () => {
    const pending = useTemplateVariablesStore
      .getState()
      .requestVariables([' name ', 'email', 'name', '']);

    expect(useTemplateVariablesStore.getState().variables).toEqual(['name', 'email']);

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue('name', ' Alice ');
      store.setVariableValue('email', ' alice@example.com ');
      store.confirm();
    });

    await expect(pending).resolves.toEqual({
      name: 'Alice',
      email: 'alice@example.com',
    });
    expect(useTemplateVariablesStore.getState().isOpen).toBe(false);
  });

  it('rejects empty values and keeps dialog open until fixed', async () => {
    const pending = useTemplateVariablesStore.getState().requestVariables(['name']);

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue('name', '   ');
      store.confirm();
    });

    expect(useTemplateVariablesStore.getState().error).toBe('Please provide a value for "name".');
    expect(useTemplateVariablesStore.getState().isOpen).toBe(true);

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue('name', 'Bob');
      store.confirm();
    });

    await expect(pending).resolves.toEqual({ name: 'Bob' });
  });

  it('returns null when user cancels', async () => {
    const pending = useTemplateVariablesStore.getState().requestVariables(['team']);

    act(() => {
      useTemplateVariablesStore.getState().cancel();
    });

    await expect(pending).resolves.toBeNull();
  });

  it('prefills the next inline request from the most recent confirmed values only', async () => {
    const first = useTemplateVariablesStore.getState().requestVariables(['name']);

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue('name', ' Alice ');
      store.confirm();
    });

    await expect(first).resolves.toEqual({ name: 'Alice' });

    const second = useTemplateVariablesStore.getState().requestVariables(['name', 'email']);
    expect(useTemplateVariablesStore.getState().values).toEqual({
      name: 'Alice',
      email: '',
    });

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue('name', 'Draft');
      store.cancel();
    });

    await expect(second).resolves.toBeNull();

    const third = useTemplateVariablesStore.getState().requestVariables(['name']);
    expect(useTemplateVariablesStore.getState().values).toEqual({ name: 'Alice' });

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.confirm();
    });

    await expect(third).resolves.toEqual({ name: 'Alice' });
  });

  it('shares the most recent confirmed values with detached requests', async () => {
    const first = useTemplateVariablesStore.getState().requestVariables(['name', 'tone']);

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue('name', ' Alice ');
      store.setVariableValue('tone', ' Friendly ');
      store.confirm();
    });

    await expect(first).resolves.toEqual({
      name: 'Alice',
      tone: 'Friendly',
    });

    useTemplateVariablesStore.getState().setDialogMode('detached');
    vi.mocked(requestTemplateVariablesDetached).mockResolvedValueOnce({
      tone: '  Formal  ',
      name: 'Alice',
    });

    const detached = useTemplateVariablesStore.getState().requestVariables(['tone']);

    expect(vi.mocked(requestTemplateVariablesDetached)).toHaveBeenCalledWith(
      ['tone'],
      { tone: 'Friendly' },
    );
    await expect(detached).resolves.toEqual({ tone: 'Formal' });
  });

  it('falls back to inline dialog when detached request fails and preserves recent values plus validation', async () => {
    const first = useTemplateVariablesStore.getState().requestVariables(['tone']);

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue('tone', ' Friendly ');
      store.confirm();
    });

    await expect(first).resolves.toEqual({ tone: 'Friendly' });

    useTemplateVariablesStore.getState().setDialogMode('detached');
    vi.mocked(requestTemplateVariablesDetached).mockRejectedValueOnce(new Error('detached failed'));

    const fallbackPending = useTemplateVariablesStore.getState().requestVariables(['tone', 'name']);
    await Promise.resolve();

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      '[TemplateVariablesStore] Detached template variables window failed, fallback to inline modal:',
      'detached failed',
    );
    expect(useTemplateVariablesStore.getState().isOpen).toBe(true);
    expect(useTemplateVariablesStore.getState().values).toEqual({
      tone: 'Friendly',
      name: '',
    });

    act(() => {
      useTemplateVariablesStore.getState().confirm();
    });

    expect(useTemplateVariablesStore.getState().error).toBe('Please provide a value for "name".');
    expect(useTemplateVariablesStore.getState().isOpen).toBe(true);

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue('name', ' Alice ');
      store.confirm();
    });

    await expect(fallbackPending).resolves.toEqual({
      tone: 'Friendly',
      name: 'Alice',
    });
  });

  it('does not pollute recent values when detached returns unresolved variables', async () => {
    const first = useTemplateVariablesStore.getState().requestVariables(['tone']);

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue('tone', ' Friendly ');
      store.confirm();
    });

    await expect(first).resolves.toEqual({ tone: 'Friendly' });

    useTemplateVariablesStore.getState().setDialogMode('detached');
    vi.mocked(requestTemplateVariablesDetached).mockResolvedValueOnce({
      tone: '  Formal  ',
      name: '   ',
    });

    const detached = useTemplateVariablesStore.getState().requestVariables(['tone', 'name']);
    await Promise.resolve();

    expect(consoleErrorSpy).toHaveBeenCalledWith(
      '[TemplateVariablesStore] Detached template variables window returned unresolved values, fallback to inline modal:',
      'Please provide a value for "name".',
    );
    expect(useTemplateVariablesStore.getState().isOpen).toBe(true);
    expect(useTemplateVariablesStore.getState().values).toEqual({
      tone: 'Formal',
      name: '',
    });
    expect(useTemplateVariablesStore.getState().recentValues).toEqual({
      tone: 'Friendly',
    });

    act(() => {
      useTemplateVariablesStore.getState().confirm();
    });

    expect(useTemplateVariablesStore.getState().error).toBe('Please provide a value for "name".');

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue('name', ' Alice ');
      store.confirm();
    });

    await expect(detached).resolves.toEqual({
      tone: 'Formal',
      name: 'Alice',
    });
    expect(useTemplateVariablesStore.getState().recentValues).toEqual({
      tone: 'Formal',
      name: 'Alice',
    });
  });

  it('cancels previous pending request when a new request starts', async () => {
    const first = useTemplateVariablesStore.getState().requestVariables(['first']);
    const second = useTemplateVariablesStore.getState().requestVariables(['second']);

    await expect(first).resolves.toBeNull();

    act(() => {
      const store = useTemplateVariablesStore.getState();
      store.setVariableValue('second', 'value');
      store.confirm();
    });

    await expect(second).resolves.toEqual({ second: 'value' });
  });
});
