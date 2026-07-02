import { describe, it, expect, vi } from 'vitest';
import { executeWorkflow } from './executor';
import { createInitialContext } from './context';
import { ConnectorRegistry } from './executor';
import { WorkflowDefinition } from '@autonode/shared';

function makeWorkflow(overrides: Partial<WorkflowDefinition> = {}): WorkflowDefinition {
  return {
    name: 'test-wf',
    steps: [{ id: 'step1', type: 'mock', with: { value: 'hello' } }],
    ...overrides,
  };
}

function makeRegistry(result = { output: 'ok' }): ConnectorRegistry {
  const registry = new Map<string, (config: Record<string, unknown>) => Promise<typeof result>>();
  registry.set('mock', async () => result);
  return registry;
}

describe('executeWorkflow', () => {
  it('runs a single step and returns updated context', async () => {
    const ctx = createInitialContext();
    const connectors = makeRegistry({ output: 'done' });
    const result = await executeWorkflow(makeWorkflow(), ctx, connectors);
    expect(result.steps['step1']).toEqual({ output: 'done' });
  });

  it('runs multiple steps sequentially', async () => {
    const ctx = createInitialContext();
    const calls: string[] = [];
    const connectors = new Map();
    connectors.set('a', async () => { calls.push('a'); return { output: 'a' }; });
    connectors.set('b', async () => { calls.push('b'); return { output: 'b' }; });

    const workflow: WorkflowDefinition = {
      name: 'multi',
      steps: [
        { id: 'stepA', type: 'a' },
        { id: 'stepB', type: 'b' },
      ],
    };

    await executeWorkflow(workflow, ctx, connectors);
    expect(calls).toEqual(['a', 'b']);
  });

  it('throws when connector is not found', async () => {
    const ctx = createInitialContext();
    const connectors = new Map();
    await expect(executeWorkflow(makeWorkflow(), ctx, connectors)).rejects.toThrow(/not found/i);
  });

  it('calls onStepStart and onStepComplete hooks', async () => {
    const ctx = createInitialContext();
    const connectors = makeRegistry({ output: 'result' });
    const onStepStart = vi.fn().mockResolvedValue(undefined);
    const onStepComplete = vi.fn().mockResolvedValue(undefined);

    await executeWorkflow(makeWorkflow(), ctx, connectors, { onStepStart, onStepComplete });

    expect(onStepStart).toHaveBeenCalledWith('step1', 'mock', { value: 'hello' });
    expect(onStepComplete).toHaveBeenCalledWith('step1', { output: 'result' });
  });

  it('calls onStepError hook when step throws', async () => {
    const ctx = createInitialContext();
    const connectors = new Map();
    connectors.set('fail', async () => { throw new Error('boom'); });
    const onStepError = vi.fn().mockResolvedValue(undefined);
    const workflow: WorkflowDefinition = { name: 'fail-wf', steps: [{ id: 's1', type: 'fail' }] };

    await expect(
      executeWorkflow(workflow, ctx, connectors, { onStepError })
    ).rejects.toThrow();

    expect(onStepError).toHaveBeenCalledWith('s1', expect.any(Error));
  });

  it('skips step when condition evaluates to false', async () => {
    const ctx = createInitialContext();
    const mockFn = vi.fn().mockResolvedValue({ output: 'ok' });
    const connectors = new Map();
    connectors.set('mock', mockFn);

    const workflow: WorkflowDefinition = {
      name: 'cond-wf',
      steps: [{ id: 's1', type: 'mock', condition: 'false' }],
    };

    await executeWorkflow(workflow, ctx, connectors);
    expect(mockFn).not.toHaveBeenCalled();
  });

  it('runs step when condition evaluates to true', async () => {
    const ctx = createInitialContext();
    const mockFn = vi.fn().mockResolvedValue({ output: 'ok' });
    const connectors = new Map();
    connectors.set('mock', mockFn);

    const workflow: WorkflowDefinition = {
      name: 'cond-wf',
      steps: [{ id: 's1', type: 'mock', condition: 'true' }],
    };

    await executeWorkflow(workflow, ctx, connectors);
    expect(mockFn).toHaveBeenCalled();
  });

  it('retries a failing step the configured number of times', async () => {
    const ctx = createInitialContext();
    let attempts = 0;
    const connectors = new Map();
    connectors.set('flaky', async () => {
      attempts++;
      if (attempts < 3) throw new Error('transient');
      return { output: 'recovered' };
    });

    const workflow: WorkflowDefinition = {
      name: 'retry-wf',
      steps: [{ id: 's1', type: 'flaky', retry: { attempts: 3, delay: 0 } }],
    };

    const result = await executeWorkflow(workflow, ctx, connectors);
    expect(result.steps['s1']).toEqual({ output: 'recovered' });
    expect(attempts).toBe(3);
  });

  describe('parallel groups', () => {
    it('runs all children and merges their results into context', async () => {
      const ctx = createInitialContext();
      const connectors = new Map();
      connectors.set('a', async () => ({ output: 'A' }));
      connectors.set('b', async () => ({ output: 'B' }));

      const workflow: WorkflowDefinition = {
        name: 'par',
        steps: [
          {
            id: 'group',
            parallel: [
              { id: 'childA', type: 'a' },
              { id: 'childB', type: 'b' },
            ],
          },
        ],
      };

      const result = await executeWorkflow(workflow, ctx, connectors);
      expect(result.steps['childA']).toEqual({ output: 'A' });
      expect(result.steps['childB']).toEqual({ output: 'B' });
      // the group container itself produces no step result
      expect(result.steps['group']).toBeUndefined();
    });

    it('runs children concurrently (not sequentially)', async () => {
      const ctx = createInitialContext();
      // childA waits on a gate that childB opens. With sequential execution this
      // would deadlock; concurrency lets both make progress.
      let openGate: () => void = () => {};
      const gate = new Promise<void>(resolve => {
        openGate = resolve;
      });
      const connectors = new Map();
      connectors.set('waiter', async () => {
        await gate;
        return { output: 'waited' };
      });
      connectors.set('opener', async () => {
        openGate();
        return { output: 'opened' };
      });

      const workflow: WorkflowDefinition = {
        name: 'concurrent',
        steps: [
          {
            id: 'group',
            parallel: [
              { id: 'a', type: 'waiter' },
              { id: 'b', type: 'opener' },
            ],
          },
        ],
      };

      const result = await executeWorkflow(workflow, ctx, connectors);
      expect(result.steps['a']).toEqual({ output: 'waited' });
      expect(result.steps['b']).toEqual({ output: 'opened' });
    });

    it('fails the workflow when any child fails (fail-fast)', async () => {
      const ctx = createInitialContext();
      const connectors = new Map();
      connectors.set('ok', async () => ({ output: 'ok' }));
      connectors.set('bad', async () => {
        throw new Error('child boom');
      });

      const workflow: WorkflowDefinition = {
        name: 'par-fail',
        steps: [
          {
            id: 'group',
            parallel: [
              { id: 'good', type: 'ok' },
              { id: 'bad', type: 'bad' },
            ],
          },
        ],
      };

      await expect(executeWorkflow(workflow, ctx, connectors)).rejects.toThrow(/child boom/);
    });

    it('lets in-flight siblings settle before a failing group rejects', async () => {
      const ctx = createInitialContext();
      let release: () => void = () => {};
      const slowDone = new Promise<void>(resolve => {
        release = resolve;
      });
      const connectors = new Map();
      // fails immediately
      connectors.set('bad', async () => {
        throw new Error('fast fail');
      });
      // resolves only after we release it, simulating a slower sibling
      connectors.set('slow', async () => {
        await slowDone;
        return { output: 'slow done' };
      });

      const onStepComplete = vi.fn().mockResolvedValue(undefined);
      const workflow: WorkflowDefinition = {
        name: 'settle',
        steps: [
          {
            id: 'group',
            parallel: [
              { id: 'bad', type: 'bad' },
              { id: 'slow', type: 'slow' },
            ],
          },
        ],
      };

      const run = executeWorkflow(workflow, ctx, connectors, { onStepComplete });
      // release the slow sibling after the fast one has already failed
      release();
      await expect(run).rejects.toThrow(/fast fail/);
      // the slow sibling completed its hook before the group rejected
      expect(onStepComplete).toHaveBeenCalledWith('slow', { output: 'slow done' });
    });

    it('skips an entire group when its condition is false', async () => {
      const ctx = createInitialContext();
      const childFn = vi.fn().mockResolvedValue({ output: 'x' });
      const connectors = new Map();
      connectors.set('c', childFn);

      const workflow: WorkflowDefinition = {
        name: 'par-cond',
        steps: [
          {
            id: 'group',
            condition: 'false',
            parallel: [{ id: 'child', type: 'c' }],
          },
        ],
      };

      const result = await executeWorkflow(workflow, ctx, connectors);
      expect(childFn).not.toHaveBeenCalled();
      expect(result.steps['child']).toBeUndefined();
    });

    it('isolates children — a child cannot read a sibling output', async () => {
      const ctx = createInitialContext();
      const seen: Record<string, unknown> = {};
      const connectors = new Map();
      connectors.set('producer', async () => ({ output: 'produced' }));
      connectors.set('reader', async (config: Record<string, unknown>) => {
        seen.sibling = config.sibling;
        return { output: 'read' };
      });

      const workflow: WorkflowDefinition = {
        name: 'isolation',
        steps: [
          {
            id: 'group',
            parallel: [
              { id: 'producer', type: 'producer' },
              { id: 'reader', type: 'reader', with: { sibling: '{{ steps.producer.output }}' } },
            ],
          },
        ],
      };

      await executeWorkflow(workflow, ctx, connectors);
      // sibling output is not visible within the same group → interpolates to ''
      expect(seen.sibling).toBe('');
    });
  });

  describe('forEach loops', () => {
    it('runs the sub-pipeline once per item with the item variable bound', async () => {
      const ctx = createInitialContext({ body: { ids: [1, 2, 3] } });
      const seen: unknown[] = [];
      const connectors = new Map();
      connectors.set('echo', async (config: Record<string, unknown>) => {
        seen.push(config.value);
        return { output: config.value };
      });

      const workflow: WorkflowDefinition = {
        name: 'loop',
        steps: [
          {
            id: 'each',
            forEach: {
              items: '{{ trigger.body.ids }}',
              as: 'item',
              steps: [{ id: 'echo', type: 'echo', with: { value: '{{ item }}' } }],
            },
          },
        ],
      };

      const result = await executeWorkflow(workflow, ctx, connectors);
      expect(seen).toEqual([1, 2, 3]);
      // the loop produces an array of per-item result maps under its own id
      const out = result.steps['each'].output as Array<Record<string, { output: unknown }>>;
      expect(out.map(r => r.echo.output)).toEqual([1, 2, 3]);
    });

    it('binds nested item fields and supports a custom `as` name', async () => {
      const ctx = createInitialContext({ body: { users: [{ name: 'Ada' }, { name: 'Linus' }] } });
      const connectors = new Map();
      connectors.set('greet', async (config: Record<string, unknown>) => ({ output: config.msg }));

      const workflow: WorkflowDefinition = {
        name: 'loop2',
        steps: [
          {
            id: 'each',
            forEach: {
              items: '{{ trigger.body.users }}',
              as: 'user',
              steps: [{ id: 'g', type: 'greet', with: { msg: 'Hi {{ user.name }}' } }],
            },
          },
        ],
      };

      const result = await executeWorkflow(workflow, ctx, connectors);
      const out = result.steps['each'].output as Array<Record<string, { output: unknown }>>;
      expect(out.map(r => r.g.output)).toEqual(['Hi Ada', 'Hi Linus']);
    });

    it('throws when items does not resolve to an array', async () => {
      const ctx = createInitialContext({ body: { ids: 'nope' } });
      const connectors = new Map();
      connectors.set('echo', async () => ({ output: 'x' }));

      const workflow: WorkflowDefinition = {
        name: 'loop-bad',
        steps: [
          {
            id: 'each',
            forEach: { items: '{{ trigger.body.ids }}', steps: [{ id: 'e', type: 'echo' }] },
          },
        ],
      };

      await expect(executeWorkflow(workflow, ctx, connectors)).rejects.toThrow(/did not resolve to an array/);
    });

    it('processes items with bounded concurrency, preserving order', async () => {
      const ctx = createInitialContext({ body: { ids: [1, 2, 3, 4] } });
      let active = 0;
      let maxActive = 0;
      const connectors = new Map();
      connectors.set('work', async (config: Record<string, unknown>) => {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise(r => setTimeout(r, 5));
        active--;
        return { output: config.value };
      });

      const workflow: WorkflowDefinition = {
        name: 'loop-conc',
        steps: [
          {
            id: 'each',
            forEach: {
              items: '{{ trigger.body.ids }}',
              concurrency: 2,
              steps: [{ id: 'w', type: 'work', with: { value: '{{ item }}' } }],
            },
          },
        ],
      };

      const result = await executeWorkflow(workflow, ctx, connectors);
      const out = result.steps['each'].output as Array<Record<string, { output: unknown }>>;
      expect(out.map(r => r.w.output)).toEqual([1, 2, 3, 4]); // order preserved
      expect(maxActive).toBeLessThanOrEqual(2); // concurrency cap respected
      expect(maxActive).toBeGreaterThan(1); // actually ran concurrently
    });

    it('fails the loop when an item fails', async () => {
      const ctx = createInitialContext({ body: { ids: [1, 2, 3] } });
      const connectors = new Map();
      connectors.set('maybe', async (config: Record<string, unknown>) => {
        if (config.value === 2) throw new Error('item 2 boom');
        return { output: config.value };
      });

      const workflow: WorkflowDefinition = {
        name: 'loop-fail',
        steps: [
          {
            id: 'each',
            forEach: {
              items: '{{ trigger.body.ids }}',
              steps: [{ id: 'm', type: 'maybe', with: { value: '{{ item }}' } }],
            },
          },
        ],
      };

      await expect(executeWorkflow(workflow, ctx, connectors)).rejects.toThrow(/item 2 boom/);
    });
  });

  describe('while/until loops', () => {
    it('until: runs at least once and stops once the post-check condition becomes true', async () => {
      const ctx = createInitialContext();
      let calls = 0;
      const connectors = new Map();
      connectors.set('check', async () => {
        calls++;
        return { output: { ready: calls >= 3 } };
      });

      const workflow: WorkflowDefinition = {
        name: 'poll',
        steps: [
          {
            id: 'poll',
            loop: {
              until: '{{ steps.check.output.ready }} == true',
              maxIterations: 10,
              steps: [{ id: 'check', type: 'check' }],
            },
          },
        ],
      };

      const result = await executeWorkflow(workflow, ctx, connectors);
      expect(calls).toBe(3);
      const out = result.steps['poll'].output as Array<Record<string, { output: unknown }>>;
      expect(out).toHaveLength(3);
      expect(out[2].check.output).toEqual({ ready: true });
    });

    it('while: pre-checks and can run zero iterations', async () => {
      const ctx = createInitialContext();
      const fn = vi.fn().mockResolvedValue({ output: 'ran' });
      const connectors = new Map();
      connectors.set('work', fn);

      const workflow: WorkflowDefinition = {
        name: 'while-zero',
        steps: [
          {
            id: 'w',
            loop: { while: 'false', maxIterations: 5, steps: [{ id: 'do', type: 'work' }] },
          },
        ],
      };

      const result = await executeWorkflow(workflow, ctx, connectors);
      expect(fn).not.toHaveBeenCalled();
      expect(result.steps['w'].output).toEqual([]);
    });

    it('while: runs until the pre-check condition goes false', async () => {
      const ctx = createInitialContext();
      let count = 0;
      const connectors = new Map();
      connectors.set('inc', async () => {
        count++;
        return { output: count };
      });

      const workflow: WorkflowDefinition = {
        name: 'while-count',
        steps: [
          {
            id: 'w',
            loop: {
              while: '{{ steps.inc.output }} < 3',
              maxIterations: 10,
              steps: [{ id: 'inc', type: 'inc' }],
            },
          },
        ],
      };

      const result = await executeWorkflow(workflow, ctx, connectors);
      // Before iteration 1, steps.inc.output is undefined -> interpolates to ''
      // -> Number('') is 0 for the numeric comparison -> "0 < 3" is true, so the
      // loop runs. It stops as soon as the accumulated output reaches 3.
      expect(count).toBe(3);
      const out = result.steps['w'].output as Array<Record<string, { output: unknown }>>;
      expect(out.map(o => o.inc.output)).toEqual([1, 2, 3]);
    });

    it('later iterations see earlier iterations accumulated step results', async () => {
      const ctx = createInitialContext();
      const seenTotals: number[] = [];
      const connectors = new Map();
      connectors.set('add', async (config: Record<string, unknown>) => {
        const prevTotal = Number(config.prevTotal) || 0;
        return { output: prevTotal + 1 };
      });
      connectors.set('observe', async (config: Record<string, unknown>) => {
        seenTotals.push(Number(config.total));
        return { output: config.total };
      });

      const workflow: WorkflowDefinition = {
        name: 'accumulate',
        steps: [
          {
            id: 'loop',
            loop: {
              until: '{{ steps.add.output }} >= 3',
              maxIterations: 10,
              steps: [
                { id: 'add', type: 'add', with: { prevTotal: '{{ steps.add.output }}' } },
                { id: 'observe', type: 'observe', with: { total: '{{ steps.add.output }}' } },
              ],
            },
          },
        ],
      };

      await executeWorkflow(workflow, ctx, connectors);
      // each iteration's `observe` step sees that same iteration's `add` output,
      // and each iteration's `add` sees the PRIOR iteration's total (1, 2, 3).
      expect(seenTotals).toEqual([1, 2, 3]);
    });

    it('until: throws when maxIterations is exhausted without the condition becoming true', async () => {
      const ctx = createInitialContext();
      const connectors = new Map();
      connectors.set('check', async () => ({ output: { ready: false } }));

      const workflow: WorkflowDefinition = {
        name: 'never-ready',
        steps: [
          {
            id: 'poll',
            loop: {
              until: '{{ steps.check.output.ready }} == true',
              maxIterations: 3,
              steps: [{ id: 'check', type: 'check' }],
            },
          },
        ],
      };

      await expect(executeWorkflow(workflow, ctx, connectors)).rejects.toThrow(/did not converge/);
    });

    it('while: throws when maxIterations is exhausted while the condition stays true', async () => {
      const ctx = createInitialContext();
      const connectors = new Map();
      connectors.set('work', async () => ({ output: 'ran' }));

      const workflow: WorkflowDefinition = {
        name: 'forever',
        steps: [
          { id: 'w', loop: { while: 'true', maxIterations: 3, steps: [{ id: 'do', type: 'work' }] } },
        ],
      };

      await expect(executeWorkflow(workflow, ctx, connectors)).rejects.toThrow(/did not converge/);
    });

    it('does not expose sub-step results on the outer context — only the loop id', async () => {
      const ctx = createInitialContext();
      const connectors = new Map();
      connectors.set('check', async () => ({ output: { ready: true } }));

      const workflow: WorkflowDefinition = {
        name: 'isolation',
        steps: [
          {
            id: 'poll',
            loop: {
              until: '{{ steps.check.output.ready }} == true',
              maxIterations: 5,
              steps: [{ id: 'check', type: 'check' }],
            },
          },
        ],
      };

      const result = await executeWorkflow(workflow, ctx, connectors);
      expect(result.steps['poll']).toBeDefined();
      expect(result.steps['check']).toBeUndefined();
    });

    it('runs iterations sequentially, not concurrently', async () => {
      const ctx = createInitialContext();
      let active = 0;
      let maxActive = 0;
      let count = 0;
      const connectors = new Map();
      connectors.set('slow', async () => {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise(r => setTimeout(r, 5));
        active--;
        count++;
        return { output: count };
      });

      const workflow: WorkflowDefinition = {
        name: 'sequential',
        steps: [
          {
            id: 'poll',
            loop: {
              until: '{{ steps.slow.output }} >= 3',
              maxIterations: 10,
              steps: [{ id: 'slow', type: 'slow' }],
            },
          },
        ],
      };

      await executeWorkflow(workflow, ctx, connectors);
      expect(maxActive).toBe(1);
    });

    it('skips the whole loop when the step-level condition is false', async () => {
      const ctx = createInitialContext();
      const fn = vi.fn().mockResolvedValue({ output: 'ran' });
      const connectors = new Map();
      connectors.set('work', fn);

      const workflow: WorkflowDefinition = {
        name: 'skip-loop',
        steps: [
          {
            id: 'poll',
            condition: 'false',
            loop: { until: 'true', maxIterations: 5, steps: [{ id: 'do', type: 'work' }] },
          },
        ],
      };

      const result = await executeWorkflow(workflow, ctx, connectors);
      expect(fn).not.toHaveBeenCalled();
      expect(result.steps['poll']).toBeUndefined();
    });
  });
});
