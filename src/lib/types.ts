// TypeScript mirror of src-tauri/src/types.rs.
// All keys are camelCase (Rust serializes with #[serde(rename_all = "camelCase")]).
// PolishMode is an exception — Rust uses lowercase serialization.

export type PolishMode = "raw" | "light" | "structured" | "formal";

export type InsertStatus = "inserted" | "pasteSent" | "copiedFallback" | "failed";

export interface DictationSession {
  id: string;
  createdAt: string; // ISO-8601
  rawTranscript: string;
  finalText: string;
  mode: PolishMode;
  stylePackId: string | null;
  translationActive: boolean;
  polishSource: string | null;
  appBundleId: string | null;
  appName: string | null;
  insertStatus: InsertStatus;
  errorCode: string | null;
  durationMs: number | null;
  dictionaryEntryCount: number | null;
  /** Whether this session recorded the original wav audio during recording (depends on prefs.recordAudioForDebug at that time).
   *  When true, frontend renders a play button in History, fetching audio bytes via read_audio_recording IPC using the id. */
  hasAudioRecording: boolean | null;
}

export interface DictionaryEntry {
  id: string;
  phrase: string;
  note: string | null;
  enabled: boolean;
  hits: number;
  createdAt: string;
}

export interface CorrectionRule {
  id: string;
  pattern: string;
  replacement: string;
  enabled: boolean;
  createdAt: string;
}

export interface VocabPreset {
  id: string;
  name: string;
  phrases: string[];
}

export interface VocabPresetStore {
  custom: VocabPreset[];
  overrides: VocabPreset[];
  disabledBuiltinPresetIds: string[];
}

export type HotkeyTrigger =
  | "rightOption"
  | "leftOption"
  | "rightControl"
  | "leftControl"
  | "rightCommand"
  | "leftCommand"
  | "fn"
  | "rightAlt"
  | "mediaPlayPause"
  | "custom";

export type HotkeyMode = "toggle" | "hold" | "doubleClick";

export interface HotkeyKey {
  code: string;
}

export interface HotkeyBinding {
  trigger: HotkeyTrigger;
  mode: HotkeyMode;
  keys?: HotkeyKey[] | null;
}

export type HotkeyAdapterKind = "macEventTap" | "windowsLowLevel";

export interface HotkeyCapability {
  adapter: HotkeyAdapterKind;
  availableTriggers: HotkeyTrigger[];
  requiresAccessibilityPermission: boolean;
  supportsModifierOnlyTrigger: boolean;
  supportsSideSpecificModifiers: boolean;
  explicitFallbackAvailable: boolean;
  statusHint: string | null;
}

export interface HotkeyInstallError {
  code: string;
  message: string;
}

export type HotkeyStatusState = "starting" | "installed" | "failed";

export interface HotkeyStatus {
  adapter: HotkeyAdapterKind;
  state: HotkeyStatusState;
  message: string | null;
  lastError: HotkeyInstallError | null;
}

export interface ShortcutBinding {
  /** Primary key, e.g. "D" / "Space" / "F1" / "RightOption" / "Shift" */
  primary: string;
  /** Modifier list, lowercase elements: "cmd" | "shift" | "alt" | "ctrl". */
  modifiers: string[];
}

/** Shortcut binding for selection voice Q&A. null means not enabled. See issue #118. */
export type QaHotkeyBinding = ShortcutBinding;

/** Custom dictation combo binding. Used when hotkey.trigger == 'custom'. */
export type ComboBinding = ShortcutBinding;

export type CodingAgentProviderId = "claude-code-cli" | "opencode-cli";
export type CodingAgentPermissionMode = "plan" | "default" | "acceptEdits" | "bypassPermissions";

/** Simulated paste shortcut key. Only effective on Windows; macOS uses AX direct write.
 *  - ctrlV       : standard paste (default; most editors, browsers, IDEs)
 *  - ctrlShiftV  : terminals like kitty / alacritty / wezterm
 *  See issue #360. */
export type PasteShortcut = "ctrlV" | "ctrlShiftV";

export type WindowsImeInstallState = "installed" | "notInstalled" | "registrationBroken" | "notWindows";

export interface WindowsImeStatus {
  state: WindowsImeInstallState;
  usingTsfBackend: boolean;
  message: string;
  dllPath: string | null;
}

export interface CustomStylePrompts {
  raw: string;
  light: string;
  structured: string;
  formal: string;
}

export interface StyleSystemPrompts {
  raw: string;
  light: string;
  structured: string;
  formal: string;
}

export type StylePackKind = "builtin" | "imported";

export interface StylePackExample {
  title?: string | null;
  input: string;
  output: string;
}

export interface StylePack {
  id: string;
  name: string;
  description: string;
  author?: string | null;
  version: string;
  kind: StylePackKind;
  baseMode: PolishMode;
  prompt: string;
  examples: StylePackExample[];
  tags: string[];
  iconPath?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  enabled: boolean;
  active: boolean;
  recommendedModel?: string | null;
  compatibleAppVersion?: string | null;
}

export interface StylePackRuntimeDiagnostics {
  packId: string;
  packName: string;
  packPrompt: string;
  packPromptChars: number;
  contextPremise: string;
  contextPremiseChars: number;
  hotwordBlock: string;
  hotwordBlockChars: number;
  historyInstruction: string;
  historyInstructionChars: number;
  singleTurnPrompt: string;
  singleTurnPromptChars: number;
  multiTurnPrompt: string;
  multiTurnPromptChars: number;
  workingLanguages: string[];
  hotwords: string[];
  contextWindowMinutes: number;
  includesContextPremise: boolean;
  includesHotwordBlock: boolean;
  includesHistoryInstruction: boolean;
  previewOmitsFrontApp: boolean;
}

export interface UserPreferences {
  hotkey: HotkeyBinding;
  dictationHotkey: ShortcutBinding;
  defaultMode: PolishMode;
  enabledModes: PolishMode[];
  activeStylePackId: string;
  styleSystemPrompts: StyleSystemPrompts;
  customStylePrompts: CustomStylePrompts;
  launchAtLogin: boolean;
  showCapsule: boolean;
  /** Temporary mute during recording, restore original mute state after stop/cancel/error. */
  muteDuringRecording: boolean;
  /** Play audio cue when entering recording state, reminding "recording started".
   *  Enabled by default; uses Web Audio API in capsule window, does not depend on showCapsule. */
  audioCueOnRecord: boolean;
  /** Recording input device name. Empty string = use system default microphone. */
  microphoneDeviceName: string;
  activeAsrProvider: string;
  activeLlmProvider: string;
  /** LLM thinking mode switch. Disabled by default; OpenAI regular chat models skip unsupported fields. See issue #402. */
  llmThinkingEnabled: boolean;
  /** Windows only: whether to restore user's original clipboard after paste succeeds. Default true. See issue #111. */
  restoreClipboardAfterPaste: boolean;
  /** Windows only: shortcut key pressed when simulating paste. See issue #360: terminals like kitty/alacritty
   *  only accept Ctrl+Shift+V, hardcoded Ctrl+V gets swallowed, dictation text only ends up in clipboard.
   *  macOS is unaffected (uses AX direct write). Default 'ctrlV' for historical behavior consistency. */
  pasteShortcut: PasteShortcut;
  /** Windows: whether to allow shortcut paste / clipboard fallback after TSF failure. Only retried via SendInput when clipboard write fails.
   *  Turning off verifies whether it's truly TSF on-screen. */
  allowNonTsfInsertionFallback: boolean;
  /** User's working languages (multiple choice, native names); injected as premise into LLM polish/translate prompt header. */
  workingLanguages: string[];
  /** Translation mode target language (single choice, native name); empty string = not enabled. See issue #4. */
  translationTargetLanguage: string;
  /** Chinese character form preference: automatically synced from UI language (simplified/traditional), not a separate exposed setting. */
  chineseScriptPreference: "auto" | "simplified" | "traditional";
  /** Final output language preference: automatically synced from UI language, not a separate exposed setting. */
  outputLanguagePreference: "auto" | "zhCn" | "zhTw" | "en" | "ja" | "ko";
  /** Whether output language follows app UI language. When true, automatically resolves outputLanguagePreference based on UI language. */
  outputLanguageFollowSystem: boolean;
  /** Selection voice Q&A hotkey. null = not enabled. See issue #118. */
  qaHotkey: QaHotkeyBinding | null;
  /** Whether to write Q&A history to local archive. See issue #118. */
  qaSaveHistory: boolean;
  /** Custom dictation combo hotkey. Used when hotkey.trigger == 'custom'. null = not set. */
  customComboHotkey: ComboBinding | null;
  /** Global hotkey to trigger translation during recording. Default Shift. */
  translationHotkey: ShortcutBinding;
  /** Global hotkey to switch to previous polish style. null = user disabled (issue #576). */
  switchStyleHotkey: ShortcutBinding | null;
  /** Global hotkey to open main window. null = user has disabled it (issue #576). */
  openAppHotkey: ShortcutBinding | null;
  /** PressInsert Computer Use: whether to enable. Default off. */
  codingAgentEnabled: boolean;
  /** Agent backend: claude-code-cli (default) / opencode-cli. */
  codingAgentProvider: CodingAgentProviderId;
  /** Agent model, null = runtime picks cheap default (sonnet). */
  codingAgentModel: string | null;
  /** Permission mode: plan/default/acceptEdits/bypassPermissions. */
  codingAgentPermissionMode: CodingAgentPermissionMode;
  /** Agent working directory, null = temp directory. */
  codingAgentWorkdir: string | null;
  /** PressInsert Computer Use hold-to-speak hotkey. null = disabled; currently only effective on macOS. */
  codingAgentVoiceHotkey: ShortcutBinding | null;
  /** Hotkey 1: voice Agent panel key. null = disabled. */
  codingAgentPanelHotkey: ShortcutBinding | null;
  /** Hotkey 2: quick-use key (select → Claude → insert back). null = not configured. */
  codingAgentQuickHotkey: ShortcutBinding | null;
  /** Local ASR currently active model id. */
  localAsrActiveModel: string;
  /** Local model download source mirror ('huggingface' / 'hf-mirror'). */
  localAsrMirror: string;
  /** How long local ASR engine keeps loaded in memory (seconds). 0 = release immediately after speaking;
   *  300 = default 5 minutes; 86400 ≈ never release (keep loaded). */
  localAsrKeepLoadedSecs: number;
  /** Windows Foundry Local Whisper currently active model alias. */
  foundryLocalAsrModel: string;
  /** Windows Foundry Local native runtime download source. */
  foundryLocalRuntimeSource: string;
  /** Windows Foundry Local Whisper language hint. Empty string means auto-detect. */
  foundryLocalAsrLanguageHint: string;
  /** Windows Foundry Local Whisper model keep-loaded seconds in runtime. */
  foundryLocalAsrKeepLoadedSecs: number;
  /** Windows sherpa-onnx local ASR currently active model alias. */
  sherpaOnnxModel: string;
  /** Windows sherpa-onnx language hint. Empty string means auto-detect. */
  sherpaOnnxLanguageHint: string;
  /** Windows sherpa-onnx model keep-loaded seconds in runtime. */
  sherpaOnnxKeepLoadedSecs: number;
  /** History retention days. 0 = no time-based cleanup (still subject to 200 entry cap). Default 7. */
  historyRetentionDays: number;
  /** Context window for conversational polish (minutes). 0 = off. Default 5. See PR-A. */
  polishContextWindowMinutes: number;
  /** Run silently at startup (don't show main window). Windows startup-from-tray scenario — only need
   *  background + tray, don't want main window disturbance. When enabled, no startup path shows a window;
   *  enter main window from menu bar / tray. Default false. */
  startMinimized: boolean;
  /** Streaming input: polish SSE outputs character-by-character while simulating keyboard events to current focus.
   *  When enabled, perceived processing latency is significantly reduced. v1 limited to macOS + OpenAI-compatible provider;
   *  other configs automatically fall back to original one-shot insertion. Default true. */
  streamingInsert: boolean;
  /** issue #440 one-time migration flag: when old config lacks this field, backend migrates old default false to true;
   *  after migration, if user manually turns off streamingInsert, it stays false. */
  streamingInsertDefaultMigrated: boolean;
  /** Whether to write final polished text back to clipboard after successful streaming insert. When enabled, Cmd+V can still
   *  re-paste this output, aligning with one-shot path behavior. Default true. */
  streamingInsertSaveClipboard: boolean;
  /** History entry limit (count). null = use default 200; 5..=200 is user-defined range. */
  historyMaxEntries: number | null;
  /** Whether to retain original microphone audio files (wav) for each session, used for troubleshooting ASR misrecognition /
   *  microphone sensitivity. Default false. When enabled, consumes disk space and is subject to the same cleanup policy
   *  as historyRetentionDays. */
  recordAudioForDebug: boolean;
  /** Max number of recent wav files to retain in recordings/. null = follows 200 hard cap; 1..=200 is user-defined range.
   *  Decoupled from historyMaxEntries — "many text records but only keep last 5 wavs" is a valid combination. */
  audioRecordingMaxEntries: number | null;
}

export interface MicrophoneDevice {
  name: string;
  isDefault: boolean;
}

/** Rust payload via `qa:state` event.
 *  v2 (issue #118 v2): supports multi-turn conversation, messages array delivered in full by backend each time (single source of truth).
 *  v2.1: with `stream:true`, LLM answer chunks pushed via `answer_delta` event to frontend for incremental rendering. */
export type QaStateKind = "idle" | "recording" | "loading" | "thinking" | "answer_delta" | "answer" | "error";

export interface QaChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface QaStatePayload {
  kind: QaStateKind;
  /** Backend-authoritative: current multi-turn conversation history (user → assistant alternating). answer event carries full version. */
  messages?: QaChatMessage[];
  /** Selection preview (first 60 chars) attached during recording state. */
  selection_preview?: string | null;
  /** Hint attached during error state. */
  error?: string;
  /** This frame's incremental string for answer_delta events. */
  chunk?: string;
}

/**
 * PressInsert Computer Use voice Agent floating window event (window label = "computer-use", event name
 * `computer-use:event`). Backend marks by `kind`, frontend renders interaction as chat structure accordingly.
 */
export type ComputerUseEvent =
  /** User bubble turn (voice command transcription). fresh=true means new session (clear history); otherwise append as subsequent turn. */
  | { kind: "user"; text: string; fresh?: boolean }
  /** Agent started, entering running state. */
  | { kind: "started" }
  /** Streaming reply delta (from CodingAgentEvent::Delta). */
  | { kind: "delta"; text: string }
  /** Tool call hint (from CodingAgentEvent::ToolUse, e.g. "Bash"). */
  | { kind: "tool"; name: string }
  /** Inline approval card: high-risk action blocked by guardrail, waiting for user Approve / Deny. */
  | { kind: "approval"; token: string; command: string; reason: string }
  /** Run completed: final result + cost (USD). */
  | { kind: "completed"; text: string; costUsd?: number | null }
  /** User cancelled running Agent from capsule. */
  | { kind: "cancelled" }
  /** Run error. */
  | { kind: "error"; message: string };

/** Built-in language list — used by frontend Settings UI, backend only receives native name strings concatenated into prompt.
 *  When adding a new language, just add an entry here (native name), no backend changes needed. */
export const SUPPORTED_LANGUAGES: readonly string[] = [
  "简体中文",
  "繁体中文",
  "English",
  "日本語",
  "한국어",
  "Français",
  "Deutsch",
  "Español",
  "Italiano",
  "Português",
  "Русский",
  "العربية",
  "Tiếng Việt",
  "ไทย",
  "हिन्दी",
] as const;

export type CapsuleState = "idle" | "recording" | "transcribing" | "polishing" | "done" | "cancelled" | "error";

export interface CapsulePayload {
  state: CapsuleState;
  level: number; // 0..1 RMS
  elapsedMs: number;
  message: string | null;
  insertedChars: number | null;
  /** Whether current session is in translation mode (user pressed Shift). See issue #4. */
  translation: boolean;
  /** Whether current is PressInsert Computer Use session: processing state text shows "using" instead of "thinking". */
  operating?: boolean;
}

export interface CredentialsStatus {
  activeAsrProvider: string;
  activeLlmProvider: string;
  asrConfigured: boolean;
  llmConfigured: boolean;
  /** Compatible with legacy field (kept during transition period). */
  volcengineConfigured: boolean;
  arkConfigured: boolean;
}

export interface TodayMetrics {
  charsToday: number;
  segmentsToday: number;
  avgLatencyMs: number;
  totalDurationMs: number;
}

export type PermissionStatus = "granted" | "denied" | "notDetermined" | "restricted" | "notApplicable";
