import { afterEach, describe, expect, test, vi } from 'vitest';

import { startAppUpdatePolling } from './appUpdatePolling';

const quarterHour = 15 * 60_000;

describe('app update polling', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test('delays startup by five seconds and polls fifteen minutes after that check', async () => {
    vi.useFakeTimers();
    const check = vi.fn().mockResolvedValue(true);
    const polling = startAppUpdatePolling(check, () => true);
    await vi.advanceTimersByTimeAsync(4_999);
    polling.resume();
    expect(check).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(quarterHour - 1);
    polling.resume();
    expect(check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(check).toHaveBeenCalledTimes(2);
    polling.stop();
    await vi.advanceTimersByTimeAsync(quarterHour);
    polling.resume();
    expect(check).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  test('recovers after being offline or failing, without duplicate wake checks', async () => {
    vi.useFakeTimers();
    let online = false;
    const check = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    const polling = startAppUpdatePolling(check, () => online);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(check).not.toHaveBeenCalled();
    online = true;
    polling.resume();
    polling.resume();
    expect(check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    polling.resume();
    await vi.advanceTimersByTimeAsync(1);
    polling.resume();
    expect(check).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(quarterHour);
    expect(check).toHaveBeenCalledTimes(3);
    polling.stop();
  });

  test('does not preempt a check or leave a pending timer after cleanup', async () => {
    vi.useFakeTimers();
    let finish!: (ok: boolean) => void;
    const check = vi.fn(() => new Promise<boolean>(resolve => { finish = resolve; }));
    const polling = startAppUpdatePolling(check, () => true);
    await vi.advanceTimersByTimeAsync(5_000 + quarterHour);
    polling.resume();
    expect(check).toHaveBeenCalledTimes(1);
    polling.stop();
    finish(true);
    await vi.advanceTimersByTimeAsync(quarterHour);
    expect(vi.getTimerCount()).toBe(0);
  });
});
