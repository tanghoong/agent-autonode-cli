import { WorkflowContext, StepResult } from '@autonode/shared';

const DEFAULT_TIMEOUT_MS = 10_000;

interface NotifySlackConfig {
  webhookUrl: string;
  text: string;
  /** Optional Slack Block Kit blocks for rich formatting. Passed through as-is. */
  blocks?: unknown[];
  timeout?: number;
}

/**
 * Posts a message to a Slack incoming webhook.
 * https://api.slack.com/messaging/webhooks
 */
export async function notifySlack(
  config: Record<string, unknown>,
  _context: WorkflowContext
): Promise<StepResult> {
  const { webhookUrl, text, blocks, timeout = DEFAULT_TIMEOUT_MS } =
    config as unknown as NotifySlackConfig;

  if (!webhookUrl) throw new Error('notify.slack: webhookUrl is required');
  if (!text) throw new Error('notify.slack: text is required');

  const payload: Record<string, unknown> = { text };
  if (blocks) payload.blocks = blocks;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);

  let response: Response;
  try {
    response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (err) {
    clearTimeout(timer);
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(`notify.slack: Request timed out after ${timeout}ms`);
    }
    throw new Error(`notify.slack: Network error - ${(err as Error).message}`);
  }
  clearTimeout(timer);

  const responseText = await response.text();
  if (!response.ok) {
    throw new Error(
      `notify.slack: Slack returned ${response.status}${responseText ? ` - ${responseText}` : ''}`
    );
  }

  return { status: response.status, output: responseText };
}
