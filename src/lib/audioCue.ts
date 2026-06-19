export interface CueTone {
  freq: number;
  startMs: number;
  durationMs: number;
  peakGain: number;
}

export function recordStartCueTones(): CueTone[] {
  return [
    { freq: 880, startMs: 0, durationMs: 130, peakGain: 0.5 },
    { freq: 1108.73, startMs: 95, durationMs: 170, peakGain: 0.55 },
  ];
}

export function cueTotalDurationMs(tones: CueTone[]): number {
  return tones.reduce((max, t) => Math.max(max, t.startMs + t.durationMs), 0);
}

type AudioContextCtor = typeof AudioContext;
interface WebkitWindow {
  webkitAudioContext?: AudioContextCtor;
}

let sharedCtx: AudioContext | null = null;
interface ActiveVoice {
  osc: OscillatorNode;
  gain: GainNode;
}
let activeVoices: ActiveVoice[] = [];
let playSeq = 0;
let stopSeq = 0;

const DEFERRED_CUE_LATE_THRESHOLD_MS = 400;

function nowMs(): number {
  return typeof performance !== "undefined" ? performance.now() : 0;
}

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

function stopVoices(): void {
  const ctx = sharedCtx;
  const now = ctx?.currentTime ?? 0;
  for (const { osc, gain } of activeVoices) {
    try {
      gain.gain.cancelScheduledValues(now);
      gain.gain.setValueAtTime(0.0001, now);
      osc.stop(now + 0.02);
    } catch {}
  }
  activeVoices = [];
}

export function stopAudioCue(): void {
  stopSeq++;
  stopVoices();
}

function scheduleCueVoices(ctx: AudioContext): void {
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
        } catch {}
      };
    } catch {}
  }
}

export function primeAudioCue(): void {
  const ctx = getContext();
  if (!ctx) return;
  if (ctx.state === "suspended") {
    ctx.resume().catch(() => undefined);
  }
}

export function playRecordStartCue(): void {
  const ctx = getContext();
  if (!ctx) return;

  if (ctx.state === "suspended") {
    const myPlay = ++playSeq;
    const stopAtRequest = stopSeq;
    const requestedAt = nowMs();
    ctx
      .resume()
      .then(() => {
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
