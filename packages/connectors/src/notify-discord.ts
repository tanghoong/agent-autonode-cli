import { WorkflowContext, StepResult } from '@autonode/shared';

const DEFAULT_TIMEOUT_MS = 10_000;

interface NotifyDiscordConfig {
  webhookUrl: string;
  content: string;
  /** Optional Discord embed objects for rich formatting. Passed through as-is. */
  embeds?: unknown[];
  timeout?: number;
}

/**
 * Posts a message to a Discord incoming webhook.
 * https://discord.com/developers/docs/resources/webhook#execute-webhook
 */
export async function notifyDiscord(
  config: Record<string, unknown>,
  _context: WorkflowContext
): Promise<StepResult> {
  const { webhookUrl, content, embeds, timeout = DEFAULT_TIMEOUT_MS } =
    config as unknown as NotifyDiscordConfig;

  if (!webhookUrl) throw new Error('notify.discord: webhookUrl is required');
  if (!content) throw new Error('notify.discord: content is required');

  const payload: Record<string, unknown> = { content };
  if (embeds) payload.embeds = embeds;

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
      throw new Error(`notify.discord: Request timed out after ${timeout}ms`);
    }
    throw new Error(`notify.discord: Network error - ${(err as Error).message}`);
  }
  clearTimeout(timer);

  // Discord returns 204 No Content on success (no body to parse).
  const responseText = response.status === 204 ? '' : await response.text();

  if (!response.ok) {
    throw new Error(
      `notify.discord: Discord returned ${response.status}${responseText ? ` - ${responseText}` : ''}`
    );
  }

  return { status: response.status, output: responseText };
}
