import { describe, it, expect } from 'vitest';
import { evaluateBooleanExpression } from './condition-eval';

describe('evaluateBooleanExpression', () => {
  it('treats simple truthy literals as true', () => {
    expect(evaluateBooleanExpression('true')).toBe(true);
    expect(evaluateBooleanExpression('1')).toBe(true);
    expect(evaluateBooleanExpression('yes')).toBe(true);
    expect(evaluateBooleanExpression('TRUE')).toBe(true);
  });

  it('treats simple falsy literals as false', () => {
    expect(evaluateBooleanExpression('false')).toBe(false);
    expect(evaluateBooleanExpression('0')).toBe(false);
    expect(evaluateBooleanExpression('no')).toBe(false);
    expect(evaluateBooleanExpression('')).toBe(false);
  });

  it('evaluates numeric comparisons', () => {
    expect(evaluateBooleanExpression('5 > 3')).toBe(true);
    expect(evaluateBooleanExpression('3 > 5')).toBe(false);
    expect(evaluateBooleanExpression('5 >= 5')).toBe(true);
    expect(evaluateBooleanExpression('4 <= 3')).toBe(false);
    expect(evaluateBooleanExpression('5 == 5')).toBe(true);
    expect(evaluateBooleanExpression('5 != 5')).toBe(false);
  });

  it('evaluates string comparisons', () => {
    expect(evaluateBooleanExpression('ready == ready')).toBe(true);
    expect(evaluateBooleanExpression('ready == pending')).toBe(false);
    expect(evaluateBooleanExpression("'ready' == 'ready'")).toBe(true);
  });

  it('falls back to non-empty-string-is-truthy when there is no operator', () => {
    expect(evaluateBooleanExpression('anything')).toBe(true);
  });
});
