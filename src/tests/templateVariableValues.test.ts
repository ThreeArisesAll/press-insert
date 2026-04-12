import { describe, expect, it } from 'vitest';
import {
  getTemplateVariableRequiredError,
  trimTemplateValues,
  validateTemplateValues,
} from '../utils/templateVariableValues';

describe('templateVariableValues helpers', () => {
  it('trims all template values without changing keys', () => {
    expect(trimTemplateValues({
      name: ' Alice ',
      tone: ' friendly  ',
    })).toEqual({
      name: 'Alice',
      tone: 'friendly',
    });
  });

  it('returns the first missing variable error after trimming', () => {
    expect(validateTemplateValues(['name', 'tone'], {
      name: '   ',
      tone: ' warm ',
    })).toEqual({
      errorMessage: getTemplateVariableRequiredError('name'),
      firstMissingVariable: 'name',
      trimmedValues: {
        name: '',
        tone: 'warm',
      },
    });
  });

  it('returns trimmed values with no error when every variable is resolved', () => {
    expect(validateTemplateValues(['name', 'tone'], {
      name: ' Alice ',
      tone: ' warm ',
    })).toEqual({
      errorMessage: null,
      firstMissingVariable: null,
      trimmedValues: {
        name: 'Alice',
        tone: 'warm',
      },
    });
  });
});
