import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import TemplateVariablesWindow from '../components/windows/TemplateVariablesWindow';
import { TEMPLATE_VARIABLES_RESOLVED_EVENT } from '../utils/templateVariablesDetachedDialog';

const mockEmit = vi.fn();
const mockClose = vi.fn().mockResolvedValue(undefined);
const mockStartDragging = vi.fn().mockResolvedValue(undefined);
const mockScaleFactor = vi.fn().mockResolvedValue(1);
const mockOuterSize = vi.fn().mockResolvedValue({ width: 400, height: 240 });
const mockSetSize = vi.fn().mockResolvedValue(undefined);
const mockSetPosition = vi.fn().mockResolvedValue(undefined);
const mockCurrentMonitor = vi.fn().mockResolvedValue({
  workArea: {
    position: { x: 0, y: 0 },
    size: { width: 1440, height: 900 },
  },
});

vi.mock('@tauri-apps/api/event', () => ({
  emit: (...args: unknown[]) => mockEmit(...args),
}));

vi.mock('@tauri-apps/api/window', () => ({
  currentMonitor: () => mockCurrentMonitor(),
  getCurrentWindow: () => ({
    close: () => mockClose(),
    startDragging: () => mockStartDragging(),
    scaleFactor: () => mockScaleFactor(),
    outerSize: () => mockOuterSize(),
    setSize: (...args: unknown[]) => mockSetSize(...args),
    setPosition: (...args: unknown[]) => mockSetPosition(...args),
  }),
}));

vi.mock('@tauri-apps/api/dpi', () => ({
  LogicalSize: class {
    width: number;
    height: number;

    constructor(width: number, height: number) {
      this.width = width;
      this.height = height;
    }
  },
  PhysicalPosition: class {
    x: number;
    y: number;

    constructor(x: number, y: number) {
      this.x = x;
      this.y = y;
    }
  },
}));

describe('TemplateVariablesWindow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState({}, '', '/?view=template-variables&requestId=req-1&variables=%5B%22name%22%5D&initialValues=%7B%22name%22%3A%22%22%7D&maxHeight=600');
  });

  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  it('blocks Enter submit when a required variable is still empty', async () => {
    render(<TemplateVariablesWindow />);

    const input = screen.getByLabelText('name');
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', charCode: 13 });

    expect(await screen.findByRole('alert')).toHaveTextContent('Please provide a value for "name".');
    expect(mockEmit).not.toHaveBeenCalled();
    expect(mockClose).not.toHaveBeenCalled();
  });

  it('submits trimmed values on Enter after the required variable is filled', async () => {
    render(<TemplateVariablesWindow />);

    const input = screen.getByLabelText('name');
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', charCode: 13 });
    expect(await screen.findByRole('alert')).toHaveTextContent('Please provide a value for "name".');

    fireEvent.change(input, { target: { value: ' Alice ' } });
    await waitFor(() => {
      expect(screen.queryByRole('alert')).toBeNull();
    });

    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', charCode: 13 });

    await waitFor(() => {
      expect(mockEmit).toHaveBeenCalledWith(TEMPLATE_VARIABLES_RESOLVED_EVENT, {
        requestId: 'req-1',
        values: { name: 'Alice' },
      });
    });
    await waitFor(() => {
      expect(mockClose).toHaveBeenCalled();
    });
  });
});
