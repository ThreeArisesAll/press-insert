import { isTauri } from "../api";
import { useTauriEventListener } from "../hooks/useTauriEventListener";
import { playRecordStartCue } from "../lib/audioCue";
import { EVENT_RECORDING_AUDIO_CUE_REQUESTED } from "../constants/tauriEvents";

export function AudioCueListener() {
  useTauriEventListener(EVENT_RECORDING_AUDIO_CUE_REQUESTED, playRecordStartCue, { enabled: isTauri });

  return null;
}
