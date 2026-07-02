import { describe, it, expect, vi, afterEach } from 'vitest';
import { notifySlack } from './notify-slack';
import { WorkflowContext } from '@autonode/shared';

const emptyContext: WorkflowContext = {
  trigger: { body: {}, headers: {}, query: {} },
  steps: {},
  env: {},
  secrets: {},
};

describe('notify.slack connector', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('throws when webhookUrl is missing', async () => {
    await expect(notifySlack({ text: 'hi' }, emptyContext)).rejects.toThrow(/webhookUrl is required/);
  });

  it('throws when text is missing', async () => {
    await expect(
      notifySlack({ webhookUrl: 'https://hooks.slack.com/x' }, emptyContext)
    ).rejects.toThrow(/text is required/);
  });

  it('posts the text payload to the webhook URL', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));

    const result = await notifySlack(
      { webhookUrl: 'https://hooks.slack.com/services/x', text: 'hello team' },
      emptyContext
    );

    expect(fetchSpy).toHaveBeenCalledWith(
      'https://hooks.slack.com/services/x',
      expect.objectContaining({ method: 'POST' })
    );
    const [, options] = fetchSpy.mock.calls[0];
    expect(JSON.parse((options as RequestInit).body as string)).toEqual({ text: 'hello team' });
    expect(result.status).toBe(200);
    expect(result.output).toBe('ok');
  });

  it('includes blocks when provided', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('ok', { status: 200 }));

    const blocks = [{ type: 'section', text: { type: 'mrkdwn', text: '*bold*' } }];
    await notifySlack(
      { webhookUrl: 'https://hooks.slack.com/services/x', text: 'hi', blocks },
      emptyContext
    );

    const [, options] = fetchSpy.mock.calls[0];
    expect(JSON.parse((options as RequestInit).body as string).blocks).toEqual(blocks);
  });

  it('throws with the response body when Slack rejects the payload', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('invalid_payload', { status: 400 })
    );

    await expect(
      notifySlack({ webhookUrl: 'https://hooks.slack.com/x', text: 'hi' }, emptyContext)
    ).rejects.toThrow(/Slack returned 400.*invalid_payload/);
  });

  it('wraps network errors with a user-friendly message', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new TypeError('Failed to fetch'));

    await expect(
      notifySlack({ webhookUrl: 'https://hooks.slack.com/x', text: 'hi' }, emptyContext)
    ).rejects.toThrow(/Network error/);
  });

  it('throws a timeout error when the request is aborted', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() => {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      return Promise.reject(err);
    });

    await expect(
      notifySlack({ webhookUrl: 'https://hooks.slack.com/x', text: 'hi', timeout: 1 }, emptyContext)
    ).rejects.toThrow(/timed out/);
  });
});
