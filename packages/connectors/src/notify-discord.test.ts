import { describe, it, expect, vi, afterEach } from 'vitest';
import { notifyDiscord } from './notify-discord';
import { WorkflowContext } from '@autonode/shared';

const emptyContext: WorkflowContext = {
  trigger: { body: {}, headers: {}, query: {} },
  steps: {},
  env: {},
  secrets: {},
};

describe('notify.discord connector', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('throws when webhookUrl is missing', async () => {
    await expect(notifyDiscord({ content: 'hi' }, emptyContext)).rejects.toThrow(/webhookUrl is required/);
  });

  it('throws when content is missing', async () => {
    await expect(
      notifyDiscord({ webhookUrl: 'https://discord.com/api/webhooks/x' }, emptyContext)
    ).rejects.toThrow(/content is required/);
  });

  it('posts the content payload to the webhook URL', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const result = await notifyDiscord(
      { webhookUrl: 'https://discord.com/api/webhooks/x', content: 'hello team' },
      emptyContext
    );

    expect(fetchSpy).toHaveBeenCalledWith(
      'https://discord.com/api/webhooks/x',
      expect.objectContaining({ method: 'POST' })
    );
    const [, options] = fetchSpy.mock.calls[0];
    expect(JSON.parse((options as RequestInit).body as string)).toEqual({ content: 'hello team' });
    expect(result.status).toBe(204);
    // Discord returns no body on success (204 No Content)
    expect(result.output).toBe('');
  });

  it('includes embeds when provided', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(null, { status: 204 }));

    const embeds = [{ title: 'Alert', description: 'something happened' }];
    await notifyDiscord(
      { webhookUrl: 'https://discord.com/api/webhooks/x', content: 'hi', embeds },
      emptyContext
    );

    const [, options] = fetchSpy.mock.calls[0];
    expect(JSON.parse((options as RequestInit).body as string).embeds).toEqual(embeds);
  });

  it('throws with the response body when Discord rejects the payload', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('{"message":"Invalid Webhook Token","code":50027}', { status: 401 })
    );

    await expect(
      notifyDiscord({ webhookUrl: 'https://discord.com/api/webhooks/x', content: 'hi' }, emptyContext)
    ).rejects.toThrow(/Discord returned 401.*Invalid Webhook Token/);
  });

  it('wraps network errors with a user-friendly message', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await expect(
      notifyDiscord({ webhookUrl: 'https://discord.com/api/webhooks/x', content: 'hi' }, emptyContext)
    ).rejects.toThrow(/Network error/);
  });

  it('throws a timeout error when the request is aborted', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() => {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      return Promise.reject(err);
    });

    await expect(
      notifyDiscord(
        { webhookUrl: 'https://discord.com/api/webhooks/x', content: 'hi', timeout: 1 },
        emptyContext
      )
    ).rejects.toThrow(/timed out/);
  });
});
