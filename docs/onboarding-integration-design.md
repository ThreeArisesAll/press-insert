# Onboarding Integration Design

## Problem

`Onboarding.tsx` is a fully implemented first-run permission guide (accessibility + microphone) that is not rendered anywhere in the application. It is an orphan component with no integration point.

## Decision

Gate the main app shell behind a permission check in `App.tsx`. If either accessibility or microphone permission is missing, render `Onboarding` instead of `AppShell`. No persistence — check permissions on every launch.

## Architecture

```
App.tsx
  ├── Loading → spinner
  ├── Permissions missing → <Onboarding onComplete={dismiss} />
  └── Permissions granted → <AppShell />
```

### New file: `src/hooks/useOnboarding.ts`

Encapsulates permission-check logic:

- On mount (Tauri env only), calls `checkAccessibilityPermission()` and `checkMicrophonePermission()`
- Returns `{ showOnboarding: boolean, dismiss: () => void }`
- `showOnboarding` is `true` while permissions are missing, `false` once granted
- `dismiss` sets a local state flag so the user can proceed without waiting for the next poll cycle
- In non-Tauri environments, `showOnboarding` is always `false`

### Modified file: `src/App.tsx`

After loading completes, call `useOnboarding()`. Conditionally render `Onboarding` or `AppShell`:

```tsx
const { showOnboarding, dismiss } = useOnboarding();

if (showOnboarding) {
  return <Onboarding onComplete={dismiss} />;
}
return <AppShell />;
```

### Unchanged files

- `Onboarding.tsx` — no changes needed
- `main.jsx` — HotkeySettingsProvider already wraps the main window
- `AppShell.tsx` — no changes
- Stores — no new stores needed
- i18n — keys already exist in all locale files

## Edge cases

- **Non-Tauri environment (browser dev):** Skip onboarding entirely — permissions are a desktop-only concept
- **Permission revoked after onboarding:** On next launch, onboarding re-appears (by design)
- **Both permissions already granted:** Onboarding is never shown; app goes straight to AppShell
- **HotkeySettingsProvider loading:** Onboarding uses `useHotkeySettings()` internally; the provider is already in scope via `main.jsx`

## Testing

- Unit test for `useOnboarding` hook: mock IPC calls, verify `showOnboarding` state transitions
- Unit test for `App.tsx`: verify Onboarding renders when permissions missing, AppShell renders when granted
- Existing tests should not break (Onboarding was never imported before)
