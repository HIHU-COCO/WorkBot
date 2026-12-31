import {
  APP_UPDATE_POLL_INTERVAL_MS,
  APP_UPDATE_STARTUP_DELAY_MS,
} from '../../../shared/appUpdate/constants';

/** Start the cadence at the delayed first check, including after a wake from sleep. */
export function startAppUpdatePolling(check: () => Promise<boolean>, online: () => boolean) {
  let nextDue = Date.now() + APP_UPDATE_STARTUP_DELAY_MS;
  let checking = false;
  let stopped = false;
  let timer = setTimeout(tick, APP_UPDATE_STARTUP_DELAY_MS);

  async function tick() {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(tick, APP_UPDATE_POLL_INTERVAL_MS);
    if (checking || !online()) return;

    checking = true;
    nextDue = Date.now() + APP_UPDATE_POLL_INTERVAL_MS;
    try {
      // A failed check can retry sooner on the next foreground/online event.
      if (!await check()) nextDue = 0;
    } finally {
      checking = false;
    }
  }

  return {
    resume() {
      if (!checking && Date.now() >= nextDue) void tick();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
