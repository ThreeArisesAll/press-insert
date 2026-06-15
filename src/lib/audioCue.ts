// Recording cue sound: synthesize a short ascending two-tone using Web Audio API, no audio files bundled.
// Provides two operations:
//   - playRecordStartCue()  plays (called when recording hotkey is pressed, entering recording state)
//   - stopAudioCue()        stops/closes (when leaving recording, or to avoid overlapping sounds when
//                            rapidly pressing the hotkey)
//
// Trigger points: capsule window (always alive, receives capsule:state events); Settings page "Preview" reuses the same.
//
// Design principle: gracefully degrade in any environment (no Web Audio, AudioContext suspended by
// autoplay policy, single tone creation failure) — never throw errors that would affect the main recording flow.

/** Synthesis parameters for a single sine tone note (relative to cue start point). */
export interface CueTone {
  /** Frequency (Hz). */
  freq: number;
  /** Start time relative to cue start point (ms). */
  startMs: number;
  /** Duration (ms). */
  durationMs: number;
  /** Exponential envelope peak gain (0..1), controls loudness. */
  peakGain: number;
}

// Rising minor third two-tone (A5 880Hz → C#6 1108.73Hz): gives "start recording" a clear, light, non-harsh feel.
// Two tones slightly overlap, perceptually fusing into a "ding-dong" rather than two separate beeps.
// Pure data → easy to unit test.
export function recordStartCueTones(): CueTone[] {
  return [
    { freq: 880, startMs: 0, durationMs: 130, peakGain: 0.16 },
    { freq: 1108.73, startMs: 95, durationMs: 170, peakGain: 0.18 },
  ];
}

/** Total cue duration (ms) = end time of the last tone. Used by callers to schedule stop / feedback playback. */
export function cueTotalDurationMs(tones: CueTone[]): number {
  return tones.reduce((max, t) => Math.max(max, t.startMs + t.durationMs), 0);
}

// Safari/WKWebView legacy prefix; use structured type instead of any to get the webkit fallback constructor.
type AudioContextCtor = typeof AudioContext;
interface WebkitWindow {
  webkitAudioContext?: AudioContextCtor;
}

// Module-level singleton. Each Tauri window is an independent webview = independent JS module instance,
// so the capsule window and Settings window each hold their own ctx / activeVoices — they won't interfere.
let sharedCtx: AudioContext | null = null;
interface ActiveVoice {
  osc: OscillatorNode;
  gain: GainNode;
}
let activeVoices: ActiveVoice[] = [];
// When AudioContext is suspended, must resume (async) first before scheduling. While waiting for resume,
// two types of events can occur — track them with two separate sequence numbers to avoid two extremes:
// "fast recording loses entire audio segment" and "recording stopped but cue plays late":
//   playSeq — increments on each new play request; if superseded when resume completes, yield (prevent overlap).
//   stopSeq — increments on each stopAudioCue; if a stop occurred during resume, decide "is it actually late?"
let playSeq = 0;
let stopSeq = 0;

// When recording ended during resume (a stop occurred), only consider it truly late if the
// "request → resume completion" elapsed time exceeds this threshold. Within threshold, still play
// a sound — quick tap on recording (resume hasn't finished yet but already stopped) should have feedback.
const DEFERRED_CUE_LATE_THRESHOLD_MS = 400;

// Fallback for no performance (theoretical), Tauri WebView always has it — elapsedMs always 0,
// never flag as late: would rather play a sound than drop one — aligns with the "fix dropped audio" intent.
function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : 0;
}

/**
 * After resume completes, determines whether a cue sound scheduled during suspension should still play. Pure function for unit testing:
 * - Superseded by a newer round of playback → don't play (let the new one handle it, avoid overlap);
 * - Recording stopped while waiting and is truly late (exceeded threshold) → don't play (avoid late cue);
 * - Others (including "stopped but resume was fast") → play normally as catch-up.
 */
export function shouldPlayDeferredCue(params: {
  superseded: boolean;
  stoppedWhileWaiting: boolean;
  elapsedMs: number;
  lateThresholdMs: number;
}): boolean {
  if (params.superseded) return false;
  if (params.stoppedWhileWaiting && params.elapsedMs > params.lateThresholdMs) return false;
  return true;
}

function resolveAudioContextCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  // window.AudioContext from global declaration; webkit prefix obtained separately with structured type to avoid any.
  const webkit = window as WebkitWindow;
  return window.AudioContext ?? webkit.webkitAudioContext ?? null;
}

function getContext(): AudioContext | null {
  const Ctor = resolveAudioContextCtor();
  if (!Ctor) return null;
  if (!sharedCtx) {
    try {
      sharedCtx = new Ctor();
    } catch {
      sharedCtx = null;
      return null;
    }
  }
  return sharedCtx;
}

// Stop currently playing nodes (does not touch playSeq / stopSeq — only for de-overlapping / cleanup).
function stopVoices(): void {
  const ctx = sharedCtx;
  const now = ctx?.currentTime ?? 0;
  for (const { osc, gain } of activeVoices) {
    try {
      gain.gain.cancelScheduledValues(now);
      // Exponential ramp cannot reach 0 — use near-zero value then stop oscillator immediately.
      gain.gain.setValueAtTime(0.0001, now);
      osc.stop(now + 0.02);
    } catch {
      // Already stopped / disconnected, ignore.
    }
  }
  activeVoices = [];
}

/** Stop/close audio cue: stop playing nodes and mark "stop occurred during operation" to let suspended resume callbacks determine they are stale. */
export function stopAudioCue(): void {
  stopSeq++;
  stopVoices();
}

// Actually schedule synthesis nodes. Must call when AudioContext is in running (not suspended) state:
// when suspended, currentTime is frozen at the pause moment, nodes get scheduled to expired time points → no sound and nodes pile up.
function scheduleCueVoices(ctx: AudioContext): void {
  // When hotkey is pressed rapidly, stop the previous round first to avoid sounds getting progressively louder.
  // Use stopVoices instead of stopAudioCue: here we shouldn't invalidate our own generation.
  stopVoices();

  const base = ctx.currentTime + 0.01;
  for (const tone of recordStartCueTones()) {
    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      const t0 = base + tone.startMs / 1000;
      const tEnd = t0 + tone.durationMs / 1000;
      osc.frequency.setValueAtTime(tone.freq, t0);
      // 5ms attack + exponential release: avoid click/pop on start/stop.
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(tone.peakGain, t0 + 0.005);
      gain.gain.exponentialRampToValueAtTime(0.0001, tEnd);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t0);
      osc.stop(tEnd + 0.02);

      const voice: ActiveVoice = { osc, gain };
      activeVoices.push(voice);
      osc.onended = () => {
        activeVoices = activeVoices.filter((v) => v !== voice);
        try {
          osc.disconnect();
          gain.disconnect();
        } catch {
          // noop
        }
      };
    } catch {
      // Single tone creation/scheduling failure does not affect other tones.
    }
  }
}

/**
 * Warm up AudioContext: create and resume as early as possible, so when recording actually starts,
 * ctx is already running — playRecordStartCue can schedule synchronously, bypassing the suspended→resume
 * async race condition — the root cause of dropped audio in quick recordings.
 * Note: under strict autoplay policy, resume without user gesture may be rejected (silently degraded),
 * in which case warm-up has no effect. Falls back to playSeq/stopSeq + late threshold backup in
 * playRecordStartCue. Tauri WebView is lenient on first resume for most users, so warm-up usually
 * enables the common path to take the synchronous branch. Called once when capsule window mounts.
 */
export function primeAudioCue(): void {
  const ctx = getContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    ctx.resume().catch(() => undefined);
  }
}

/** Play "start recording" cue. Silently degrades when Web Audio is unavailable or suspended and cannot be resumed. */
export function playRecordStartCue(): void {
  const ctx = getContext();
  if (!ctx) return;

  // WKWebView / WebView2 AudioContext is often suspended: must resume first before scheduling,
  // cannot schedule nodes using frozen currentTime before resume completes. resume() failure also does not throw (silent degrade).
  if (ctx.state === "suspended") {
    const myPlay = ++playSeq;
    const stopAtRequest = stopSeq;
    const requestedAt = nowMs();
    ctx
      .resume()
      .then(() => {
        // Yield if superseded by newer playback round; discard if recording stopped during wait and resume is truly late;
        // otherwise play as catch-up — quick tap on recording (resume hasn't finished yet but already stopped) should still have cue.
        if (
          shouldPlayDeferredCue({
            superseded: myPlay !== playSeq,
            stoppedWhileWaiting: stopSeq !== stopAtRequest,
            elapsedMs: nowMs() - requestedAt,
            lateThresholdMs: DEFERRED_CUE_LATE_THRESHOLD_MS,
          })
        ) {
          scheduleCueVoices(ctx);
        }
      })
      .catch(() => undefined);
    return;
  }

  scheduleCueVoices(ctx);
}
