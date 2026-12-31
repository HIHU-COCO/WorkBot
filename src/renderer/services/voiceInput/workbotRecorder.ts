import { AsrApiCode } from '../../../shared/asr/constants';
import { AsrClientError, getFallbackAsrErrorMessage } from './errors';
import type { RealtimeVoiceInputSession } from './realtimeAsrClient';
import { startRealtimeVoiceRecording } from './realtimeAudioRecorder';

// The LAN recognizer handles complete utterances. Keep audio in memory and
// transmit only after stop. Cancel and microphone errors discard all frames.
export async function recordWorkBotVoice(id: string): Promise<RealtimeVoiceInputSession> {
  const bridge = window.electron.asr;
  const failure = (code: number) => new AsrClientError(getFallbackAsrErrorMessage(code), code);
  if (!id) throw failure(AsrApiCode.Unauthorized);
  const chunks: Uint8Array[] = [];
  let size = 0;
  let cancelled = false;
  const discard = () => {
    cancelled = true;
    chunks.length = 0;
    void bridge.cancelDictation(id).catch(() => undefined);
  };
  const recorder = await startRealtimeVoiceRecording({
    chunkIntervalMillis: 200,
    onPcmChunk(chunk) {
      if (cancelled) return;
      size += chunk.length;
      if (size <= 62 * 32000) chunks.push(chunk);
    },
  }).catch(error => { discard(); throw error; });
  return {
    maxSessionSeconds: 60,
    quota: null,
    getConsumedSeconds: () => Math.ceil(size / 32000),
    cancel() { recorder.cancel(); discard(); },
    async stop() {
      try {
        await recorder.stop();
        if (cancelled) throw failure(AsrApiCode.AudioInvalid);
        if (size > 62 * 32000) throw failure(AsrApiCode.AudioTooLong);
        const bytes = new Uint8Array(size);
        let offset = 0;
        for (const chunk of chunks) {
          bytes.set(chunk, offset);
          offset += chunk.length;
        }
        chunks.length = 0;
        const result = await bridge.finishDictation(id, bytes);
        if ('code' in result) throw failure(result.code);
        if (cancelled) throw failure(AsrApiCode.AudioInvalid);
        return result.text;
      } finally { discard(); }
    },
  };
}
