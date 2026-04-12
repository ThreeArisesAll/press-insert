import { describe, expect, it } from 'vitest';
import { joinComboTextParts } from '../utils/comboInsertText';

describe('joinComboTextParts', () => {
  it('joins with spaces and does not append punctuation', () => {
    expect(joinComboTextParts(['Alpha', 'Beta'])).toBe('Alpha Beta');
  });

  it('keeps existing punctuation in source text unchanged', () => {
    expect(joinComboTextParts(['Alpha.', 'Beta'])).toBe('Alpha. Beta');
    expect(joinComboTextParts(['Alpha\u3002', 'Beta'])).toBe('Alpha\u3002 Beta');
    expect(joinComboTextParts(['Alpha?', 'Beta'])).toBe('Alpha? Beta');
    expect(joinComboTextParts(['Alpha.', 'Beta?'])).toBe('Alpha. Beta?');
  });

  it('respects existing whitespace edges', () => {
    expect(joinComboTextParts(['Alpha   ', 'Beta'])).toBe('Alpha   Beta');
    expect(joinComboTextParts(['Alpha', '  Beta'])).toBe('Alpha  Beta');
  });

  it('keeps single-part text unchanged', () => {
    expect(joinComboTextParts(['Only one'])).toBe('Only one');
    expect(joinComboTextParts(['Done!'])).toBe('Done!');
  });

  it('can disable auto-space injection', () => {
    expect(joinComboTextParts(['Alpha', 'Beta'], { autoAppendSpace: false })).toBe('AlphaBeta');
    expect(joinComboTextParts(['Alpha ', 'Beta'], { autoAppendSpace: false })).toBe('Alpha Beta');
  });
});
