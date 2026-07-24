import { invokeOrMock } from "./_invoke";
import type { DictationSession } from "../lib/types";
import { mockHistory } from "./_mocks";

export function listHistory(): Promise<DictationSession[]> {
  return invokeOrMock("list_history", undefined, () => mockHistory);
}

export function deleteHistoryEntry(id: string): Promise<void> {
  return invokeOrMock("delete_history_entry", { id }, () => undefined);
}

export function clearHistory(): Promise<void> {
  return invokeOrMock("clear_history", undefined, () => undefined);
}

export function readAudioRecording(sessionId: string): Promise<Uint8Array> {
  return invokeOrMock("read_audio_recording", { sessionId }, () => new Uint8Array()).then((value) => {
    if (value instanceof Uint8Array) return value;
    if (Array.isArray(value)) return new Uint8Array(value as number[]);
    return new Uint8Array(value as ArrayBuffer);
  });
}
