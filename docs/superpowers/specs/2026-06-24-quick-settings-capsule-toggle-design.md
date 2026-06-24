# Quick Settings Bar Capsule Toggle

## Goal

Add a new button to the Quick Settings Bar that toggles whether the recording capsule overlay is shown during dictation.

## Context

- The `showCapsule` preference already exists in `UserPreferences` (`src/lib/types.ts`) and is wired through `HotkeySettingsContext`.
- The setting is currently exposed as a switch in `RecordingInputOutput.tsx`.
- The backend reads `show_capsule` in `src-tauri/src/coordinator/capsule.rs` to decide whether to display the capsule window during recording.
- The previous task added a Trigger Mode toggle button to the Quick Settings Bar; this button will be placed immediately to its right.

## Design Decisions

- **Interaction**: Single on/off toggle button. Clicking flips `prefs.showCapsule`.
- **Placement**: Immediately to the right of the Trigger Mode button.
- **Visual state**: Use `text-primary` when `showCapsule` is true; `text-foreground` when false. This matches the Sound, Tooltip, and Auto-Space toggle buttons.
- **Icon**: New `CapsuleIcon` in `src/components/Icon.tsx`, a rounded pill/capsule shape.
- **Tooltip**: `Capsule: {{mode}}`, where `{{mode}}` resolves to `common.on` / `common.off`.

## Affected Files

1. `src/components/Icon.tsx` — add `CapsuleIcon`.
2. `src/components/QuickSettingsBar.tsx` — add toggle button.
3. `src/i18n/en.ts`, `src/i18n/zh-CN.ts`, `src/i18n/zh-TW.ts`, `src/i18n/ja.ts`, `src/i18n/ko.ts` — add `nav.capsule` and `nav.toggleCapsule` keys.

## Implementation Approach

Inline the button inside `QuickSettingsBar.tsx` next to the Trigger Mode button, using the same hooks and styling patterns as existing toggles.

## Data Flow

1. `QuickSettingsBar` reads `prefs.showCapsule` from `useHotkeySettings()`.
2. On click, call `updatePrefs({ ...prefs, showCapsule: !prefs.showCapsule })`.
3. `HotkeySettingsContext` persists via `setSettings`; the backend already respects the preference when showing/hiding the capsule window.

## UI Behavior

- If `prefs` is not loaded yet, the button is not rendered.
- Uses the same `QUICK_SETTINGS_BUTTON_CLASS` and `blurOnFocus` / `blurAfterClick` behavior as neighboring buttons.
- `aria-label` uses `nav.toggleCapsule`.

## Testing

- No new UI tests (per project rules).
- Verify with `npm run build`, `npm run test`, and `npm run i18n:check`.
