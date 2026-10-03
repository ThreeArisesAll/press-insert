export type PolishMode = "raw" | "light" | "structured" | "formal";

export type InsertStatus = "inserted" | "pasteSent" | "copiedFallback" | "failed";

export interface DictationSession {
  id: string;
  createdAt: string;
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
  primary: string;
  modifiers: string[];
}

export type QaHotkeyBinding = ShortcutBinding;

export type ComboBinding = ShortcutBinding;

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

export type StylePackKind = "builtin" | "custom";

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
  muteDuringRecording: boolean;
  audioCueOnRecord: boolean;
  microphoneDeviceName: string;
  activeAsrProvider: string;
  activeLlmProvider: string;
  llmThinkingEnabled: boolean;
  pasteShortcut: PasteShortcut;
  allowNonTsfInsertionFallback: boolean;
  translationTargetLanguage: string;
  outputLanguageVariants: Record<string, string>;
  qaHotkey: QaHotkeyBinding;
  qaSaveHistory: boolean;
  customComboHotkey: ComboBinding | null;
  translationHotkey: ShortcutBinding;
  historyRetentionDays: number;
  polishContextWindowMinutes: number;
  startMinimized: boolean;
  streamingInsert: boolean;
  streamingInsertDefaultMigrated: boolean;
  streamingInsertSaveClipboard: boolean;
  historyMaxEntries: number | null;
  recordAudioForDebug: boolean;
  audioRecordingMaxEntries: number | null;
}

export interface MicrophoneDevice {
  name: string;
  isDefault: boolean;
}

export interface PreferencesSnapshot {
  prefs: UserPreferences;
  revision: number;
}

export type PreferencesPatch = Partial<
  Pick<
    UserPreferences,
    | "dictationHotkey"
    | "qaHotkey"
    | "translationHotkey"
    | "launchAtLogin"
    | "muteDuringRecording"
    | "audioCueOnRecord"
    | "microphoneDeviceName"
    | "activeAsrProvider"
    | "activeLlmProvider"
    | "llmThinkingEnabled"
    | "pasteShortcut"
    | "allowNonTsfInsertionFallback"
    | "translationTargetLanguage"
    | "qaSaveHistory"
    | "historyRetentionDays"
    | "polishContextWindowMinutes"
    | "startMinimized"
    | "streamingInsert"
    | "streamingInsertSaveClipboard"
    | "historyMaxEntries"
    | "recordAudioForDebug"
    | "audioRecordingMaxEntries"
  >
> & { hotkeyMode?: HotkeyMode; outputLanguageVariants?: Record<string, string | null> };

export type QaStateKind = "idle" | "recording" | "loading" | "thinking" | "answer_delta" | "answer" | "error";

export interface QaChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface QaStatePayload {
  kind: QaStateKind;
  messages?: QaChatMessage[];
  selection_preview?: string | null;
  error?: string;
  chunk?: string;
}

export const SUPPORTED_LANGUAGES: readonly string[] = [
  "English",
  "한국어",
  "日本語",
  "简体中文",
  "繁体中文",
  "Deutsch",
  "Español",
  "Français",
  "Italiano",
  "Português",
  "Tiếng Việt",
  "Русский",
  "العربية",
  "हिन्दी",
  "ไทย",
] as const;

export interface VariantOption {
  key: string;
  displayName: string;
}

export interface VariantLanguage {
  key: string;
  name: string;
  variants: VariantOption[];
}

export interface SupportedVariants {
  languages: VariantLanguage[];
}

export function setOutputLanguageVariant(
  current: Record<string, string>,
  languageFamily: string,
  variantKey: string,
): Record<string, string> {
  const next = { ...current };
  if (variantKey) {
    next[languageFamily] = variantKey;
  } else {
    delete next[languageFamily];
  }
  return next;
}

export type CapsuleState = "idle" | "recording" | "transcribing" | "polishing" | "done" | "cancelled" | "error";

export interface CapsulePayload {
  state: CapsuleState;
  level: number;
  elapsedMs: number;
  message: string | null;
  insertedChars: number | null;
  translation: boolean;
  operating?: boolean;
}

export interface CredentialsStatus {
  activeAsrProvider: string;
  activeLlmProvider: string;
  asrConfigured: boolean;
  llmConfigured: boolean;
}

export interface TodayMetrics {
  charsToday: number;
  segmentsToday: number;
  avgLatencyMs: number;
  totalDurationMs: number;
}

export type PermissionStatus = "granted" | "denied" | "notDetermined" | "restricted" | "notApplicable";
