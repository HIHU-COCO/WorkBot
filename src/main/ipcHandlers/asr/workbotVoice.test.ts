import { expect, test, vi } from 'vitest';

import { createRecorder } from './workbotVoice';

test('one capture per caller, bounded PCM, no replay and no stale account audio', async () => {
  const request = vi.fn(async () => Response.json({ text: '会议开始' }));
  let active = true;
  const handler = createRecorder(() => ({ current: () => active, request }));
  const first = handler.start();
  const pcm = new Uint8Array(32000);
  expect(await handler.finish(first, pcm)).toEqual({ text: '会议开始' });
  expect(await handler.finish(first, pcm)).not.toHaveProperty('text');
  expect(await handler.finish(handler.start(), new Uint8Array(1))).not.toHaveProperty('text');
  const canceled = handler.start();
  handler.cancel(canceled);
  expect(await handler.finish(canceled, pcm)).not.toHaveProperty('text');
  const old = handler.start();
  active = false;
  expect(await handler.finish(old, pcm)).not.toHaveProperty('text');
  expect(request).toHaveBeenCalledTimes(1);
});

test('cancel and logout discard late responses', async () => {
  let active = true;
  const request = vi.fn(async () => Response.json({ text: 'late' }));
  const handler = createRecorder(() => ({ current: () => active, request }));
  const id = handler.start();
  const promise = handler.finish(id, new Uint8Array(16000));
  handler.cancel(id);
  expect(await promise).not.toHaveProperty('text');
  const id2 = handler.start();
  const promise2 = handler.finish(id2, new Uint8Array(16000));
  active = false;
  expect(await promise2).not.toHaveProperty('text');
});
