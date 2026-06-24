# Quick Settings Bar Trigger Mode Toggle

## Goal

Add a new button to the Quick Settings Bar that lets the user toggle the recording trigger mode between `toggle` (tap to start/stop) and `hold` (push-to-talk).

## Context

- The existing mode selector lives in `src/components/modals/settings/components/RecordingInputOutput.tsx` as a `SegmentedControl`.
- The mode state is owned by `HotkeySettingsContext` (`src/state/HotkeySettingsContext.tsx`) and persisted via `setSettings`.
- The Quick Settings Bar (`src/components/QuickSettingsBar.tsx`) already contains similar stateful toggle buttons for theme, window behavior, sound, content tooltip, and auto-space.

## Design Decisions

- **Interaction**: Two-state toggle button. Each click cycles `toggle` → `hold` → `toggle`.
- **Placement**: Immediately to the right of the Auto-Space button.
- **Visual state**: Button color stays `text-foreground`; only the icon changes based on current mode.
- **Icons**: Two new SVG icons in `src/components/Icon.tsx`:
  - `TriggerToggleIcon`: horizontal track with a circle, indicating tap-to-toggle.
  - `TriggerHoldIcon`: finger/hand pressing down, indicating push-to-hold.
- **Tooltip**: `Trigger Mode: {{mode}}`, where `{{mode}}` resolves to the existing `settings.recording.modeToggle` / `settings.recording.modeHold` labels.

## Affected Files

1. `src/components/Icon.tsx` — add `TriggerToggleIcon` and `TriggerHoldIcon`.
2. `src/components/QuickSettingsBar.tsx` — import `useHotkeySettings`, add toggle button.
3. `src/i18n/en.ts`, `src/i18n/zh-CN.ts`, `src/i18n/zh-TW.ts`, `src/i18n/ja.ts`, `src/i18n/ko.ts` — add `nav.triggerMode` and `nav.toggleTriggerMode` keys.

## Implementation Approach

Inline the button inside `QuickSettingsBar.tsx`. This matches the existing pattern used for theme, window behavior, sound, tooltip, and auto-space toggles and avoids introducing a single-use component file.

## Data Flow

1. `QuickSettingsBar` reads `prefs.hotkey.mode` from `useHotkeySettings()`.
2. On click, compute `nextMode = mode === "toggle" ? "hold" : "toggle"`.
3. Call `updatePrefs({ ...prefs, hotkey: { ...prefs.hotkey, mode: nextMode } })`.
4. `HotkeySettingsContext` handles optimistic state update, persists via `setSettings`, and reconciles `prefs:changed` events.

## UI Behavior

- If `prefs` is not loaded yet, the button is not rendered.
- The button uses the same `QUICK_SETTINGS_BUTTON_CLASS` styling and `blurOnFocus` / `blurAfterClick` behavior as neighboring buttons.
- `aria-label` uses `nav.toggleTriggerMode`.

## Testing

- No new UI tests (per project rules).
- Verify with `npm run build`, `npm run test`, and `npm run i18n:check`.
