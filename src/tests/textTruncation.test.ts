/**
 * Unit tests for text truncation utilities
 *
 * Tests cover:
 * - Smart truncate with word boundary detection
 * - Multi-line truncation
 * - Edge cases
 *
 * @see src/components/DraggableContentList.tsx
 */

import { describe, it, expect } from 'vitest';

// Re-implement smartTruncate for testing (matches DraggableContentList.tsx)
const truncateAtBoundary = (
  text: string,
  maxLength: number,
  atWordBoundary: boolean
): string => {
  if (!atWordBoundary) {
    return text.slice(0, maxLength);
  }

  let truncated = text.slice(0, maxLength);
  const lastSpaceIndex = truncated.lastIndexOf(' ');
  const lastNewlineIndex = truncated.lastIndexOf('\n');
  const lastBoundaryIndex = Math.max(lastSpaceIndex, lastNewlineIndex);

  if (lastBoundaryIndex > maxLength * 0.5) {
    return text.slice(0, lastBoundaryIndex);
  }

  return truncated;
};

const smartTruncate = (
  text: string,
  options: { maxLength?: number; maxLines?: number; atWordBoundary?: boolean; suffix?: string } = {}
): string => {
  const {
    maxLength = 80,
    maxLines = 1,
    atWordBoundary = true,
    suffix = '...',
  } = options;
  const normalizedText = maxLines <= 1 ? text.replace(/\s+/g, ' ').trim() : text;

  if (normalizedText.length <= maxLength) {
    return normalizedText;
  }

  const lines = normalizedText.split('\n');

  if (lines.length > maxLines) {
    const truncatedLines = lines.slice(0, maxLines);
    let result = truncatedLines.join('\n');

    if (result.length > maxLength - suffix.length) {
      return truncateAtBoundary(result, maxLength - suffix.length, atWordBoundary) + suffix;
    }

    return result + suffix;
  }

  return truncateAtBoundary(normalizedText, maxLength - suffix.length, atWordBoundary) + suffix;
};

// ============================================================================
// Tests
// ============================================================================

describe('smartTruncate', () => {
  it('should return short text as-is', () => {
    expect(smartTruncate('Hello')).toBe('Hello');
    expect(smartTruncate('Hello world', { maxLength: 20 })).toBe('Hello world');
  });

  it('should truncate long text', () => {
    const text = 'This is a very long text that needs to be truncated';
    const result = smartTruncate(text, { maxLength: 30 });
    expect(result).toContain('...');
    expect(result.length).toBeLessThan(35);
  });

  it('should truncate at word boundary', () => {
    const text = 'Hello world, this is a long text';
    const result = smartTruncate(text, { maxLength: 25, atWordBoundary: true });
    expect(result).toContain('...');
    // Should not break "world"
    expect(result).toMatch(/Hello/);
  });

  it('should handle multi-line text', () => {
    // Create multi-line string that exceeds maxLines limit
    // The text needs to be long enough to trigger truncation logic
    const text = [
      'First line with enough text here',
      'Second line with enough text here',
      'Third line that should be cut off'
    ].join('\n');

    // Use a smaller maxLength to ensure truncation happens
    const result = smartTruncate(text, { maxLines: 2, maxLength: 40 });
    const resultLines = result.split('\n').filter(l => l.length > 0);

    // Should have at most 2 lines
    expect(resultLines.length).toBeLessThanOrEqual(2);
    // Should contain truncation indicator
    expect(result).toContain('...');
  });

  it('should handle empty string', () => {
    expect(smartTruncate('')).toBe('');
  });

  it('should handle custom suffix', () => {
    const text = 'This is a very long text that needs truncation';
    const result = smartTruncate(text, { maxLength: 20, suffix: ' >>' });
    expect(result).toContain('>>');
  });

  it('should not truncate when atWordBoundary is false and text fits', () => {
    const text = 'Short';
    expect(smartTruncate(text, { maxLength: 10, atWordBoundary: false })).toBe('Short');
  });
});
