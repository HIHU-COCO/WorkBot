import { randomUUID } from 'node:crypto';

import { afterEach, expect, test, vi } from 'vitest';

import type { CoworkSession } from '../coworkStore';
import { projectPhoneTasks, WorkBotPhone } from './workbotPhone';

afterEach(() => { vi.useRealTimers(); });
test('projects only text from the linked tasks and skips internal tool and thinking messages', () => {
  const read = vi.fn(() => ({
    title: 'test', status: 'completed', messages: [
      { type: 'user', content: 'question' },
      { type: 'tool_result', content: 'private' },
      { type: 'assistant', metadata: { isThinking: true }, content: 'private' },
      { type: 'assistant', content: 'answer' },
    ],
  } as CoworkSession));
  const projected = projectPhoneTasks(new Map([['public', 'internal']]), read);
  expect(read).toHaveBeenCalledWith('internal');
  expect(projected[0].messages.map(m => m.text)).toEqual(['question', 'answer']);
  expect(JSON.stringify(projected)).not.toMatch(/internal|private/);
});
test('approval is local, replay is idempotent, stale requests and account changes cannot run tasks', async () => {
  vi.useFakeTimers();
  let current = true;
  const command = { id: randomUUID(), task: '', prompt: 'test' };
  let approved = false;
  const awake = vi.fn();
  const submit = vi.fn(async () => 'session');
  const bridge = new WorkBotPhone({
    session: () => current ? {
      base: 'https://site.test/workbot', current: () => current,
      async request(data) {
        const { action } = data as { action: string };
        if (action === 'open') return Response.json({ code: '12345678', ticket: 't'.repeat(43) });
        if (action === 'approve') approved = true;
        return Response.json({ check: '1234', approved, pending: command, ttl: 30000 });
      },
    } : null,
    submit, read: () => null, awake,
  });
  const initial = await bridge.control('open');
  expect(initial.url).toBe('https://site.test/workbot/mobile/#12345678');
  await vi.advanceTimersByTimeAsync(1800);
  await bridge.control('awake');
  await bridge.control('approve', 'wrong');
  expect(submit).not.toHaveBeenCalled();
  await bridge.control('approve', '1234');
  await vi.advanceTimersByTimeAsync(2000);
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledWith('test', command.id, undefined);
  current = false;
  await vi.advanceTimersByTimeAsync(2600);
  expect((await bridge.control('state')).phase).toBe('signedOut');
  expect(awake).toHaveBeenLastCalledWith(false);
});
