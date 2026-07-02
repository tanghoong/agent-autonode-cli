/**
 * A safe, eval-free boolean expression evaluator used by `loop.while`/`loop.until`.
 *
 * This mirrors the comparison logic in `@autonode/connectors`'s `condition`
 * connector, but lives in the engine so the executor doesn't need to depend on
 * connectors (connectors already depends on engine — a dependency the other
 * way would be circular). The two intentionally stay independent copies rather
 * than sharing a module across that boundary.
 */

type ComparisonOperator = '===' | '!==' | '==' | '!=' | '>=' | '<=' | '>' | '<';

const COMPARISON_OPERATORS: ComparisonOperator[] = ['===', '!==', '==', '!=', '>=', '<=', '>', '<'];

function compareValues(left: string, op: ComparisonOperator, right: string): boolean {
  const lNum = Number(left);
  const rNum = Number(right);
  const bothNumeric = !Number.isNaN(lNum) && !Number.isNaN(rNum);

  switch (op) {
    case '===':
      return left === right;
    case '!==':
      return left !== right;
    case '==':
      return bothNumeric ? lNum === rNum : left === right;
    case '!=':
      return bothNumeric ? lNum !== rNum : left !== right;
    case '>=':
      return bothNumeric ? lNum >= rNum : left >= right;
    case '<=':
      return bothNumeric ? lNum <= rNum : left <= right;
    case '>':
      return bothNumeric ? lNum > rNum : left > right;
    case '<':
      return bothNumeric ? lNum < rNum : left < right;
  }
}

/**
 * Evaluates an already-interpolated expression string as a boolean: simple
 * truthy/falsy literals ("true"/"1"/"yes", "false"/"0"/"no"/""), a single safe
 * comparison (`<left> <op> <right>`), or falls back to non-empty-string-is-truthy.
 */
export function evaluateBooleanExpression(expression: string): boolean {
  const trimmed = expression.trim();

  const lower = trimmed.toLowerCase();
  if (lower === 'true' || lower === '1' || lower === 'yes') return true;
  if (lower === 'false' || lower === '0' || lower === 'no' || lower === '') return false;

  for (const op of COMPARISON_OPERATORS) {
    const idx = trimmed.indexOf(op);
    if (idx === -1) continue;

    const left = trimmed.slice(0, idx).trim().replace(/^['"]|['"]$/g, '');
    const right = trimmed.slice(idx + op.length).trim().replace(/^['"]|['"]$/g, '');

    // Make sure neither side contains further operators to avoid partial matches
    if (left.includes('(') || right.includes(')')) continue;

    return compareValues(left, op, right);
  }

  return Boolean(trimmed);
}
