import { isTauri } from "../api";
import { useTauriEventListener } from "../hooks/useTauriEventListener";
import { playRecordStartCue } from "../lib/audioCue";
import { VOICE_INPUT_AVAILABLE } from "../lib/voiceInputAvailability";
import { EVENT_RECORDING_AUDIO_CUE_REQUESTED } from "../constants/tauriEvents";

export function AudioCueListener() {
  useTauriEventListener(EVENT_RECORDING_AUDIO_CUE_REQUESTED, playRecordStartCue, {
    enabled: isTauri && VOICE_INPUT_AVAILABLE,
  });

  return null;
}
