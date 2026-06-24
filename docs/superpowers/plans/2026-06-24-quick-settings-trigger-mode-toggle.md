# Quick Settings Bar Trigger Mode Toggle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a two-state toggle button to the Quick Settings Bar that switches the recording trigger mode between `toggle` and `hold`.

**Architecture:** Inline the new button inside `QuickSettingsBar.tsx` next to the existing Auto-Space button, matching the existing toggle-button pattern. Read and write the mode through `useHotkeySettings()` so the new control stays in sync with the `RecordingInputOutput` settings panel.

**Tech Stack:** React, TypeScript, Tailwind CSS, zustand (for other Quick Settings state), Tauri IPC (via `HotkeySettingsContext`).

---

## File Structure

| File                                  | Change | Responsibility                                                        |
| ------------------------------------- | ------ | --------------------------------------------------------------------- |
| `src/components/Icon.tsx`             | Modify | Add `TriggerToggleIcon` and `TriggerHoldIcon` SVG components.         |
| `src/components/QuickSettingsBar.tsx` | Modify | Add trigger-mode toggle button and hook into `HotkeySettingsContext`. |
| `src/i18n/en.ts`                      | Modify | Add `nav.triggerMode` and `nav.toggleTriggerMode` keys.               |
| `src/i18n/zh-CN.ts`                   | Modify | Add Chinese (Simplified) translations.                                |
| `src/i18n/zh-TW.ts`                   | Modify | Add Chinese (Traditional) translations.                               |
| `src/i18n/ja.ts`                      | Modify | Add Japanese translations.                                            |
| `src/i18n/ko.ts`                      | Modify | Add Korean translations.                                              |

---

### Task 1: Add trigger-mode icons to `Icon.tsx`

**Files:**

- Modify: `src/components/Icon.tsx`

- [ ] **Step 1.1: Add `TriggerToggleIcon`**

Insert near the existing icon exports (e.g. after `VoiceIcon`):

```tsx
export const TriggerToggleIcon: React.FC<{ className?: string }> = ({ className = "w-5 h-5" }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
  >
    <rect x="2" y="8" width="20" height="8" rx="4" />
    <circle cx="9" cy="12" r="3" />
  </svg>
);
```

- [ ] **Step 1.2: Add `TriggerHoldIcon`**

```tsx
export const TriggerHoldIcon: React.FC<{ className?: string }> = ({ className = "w-5 h-5" }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
  >
    <path d="M12 11.5V5a2.5 2.5 0 0 0-5 0v7.5" />
    <path d="M8.5 11.5v-2a2.5 2.5 0 0 1 5 0v5" />
    <path d="M19 13.5c0 3.5-3.5 6.5-7 6.5s-7-3-7-6.5" />
    <path d="M19 10.5v3" />
    <path d="M22 12.5v1" />
  </svg>
);
```

- [ ] **Step 1.3: Verify TypeScript compiles**

Run: `npx tsc --noEmit`
Expected: No new errors from `Icon.tsx`.

---

### Task 2: Add i18n keys

**Files:**

- Modify: `src/i18n/en.ts`, `src/i18n/zh-CN.ts`, `src/i18n/zh-TW.ts`, `src/i18n/ja.ts`, `src/i18n/ko.ts`

- [ ] **Step 2.1: Add English keys**

In `src/i18n/en.ts`, inside `nav:`, add after `licensePro`:

```ts
    triggerMode: "Trigger Mode: {{mode}}",
    toggleTriggerMode: "Toggle Trigger Mode",
```

- [ ] **Step 2.2: Add Simplified Chinese keys**

In `src/i18n/zh-CN.ts`, inside `nav:`, add after `licensePro`:

```ts
    triggerMode: "录音方式：{{mode}}",
    toggleTriggerMode: "切换录音方式",
```

- [ ] **Step 2.3: Add Traditional Chinese keys**

In `src/i18n/zh-TW.ts`, inside `nav:`, add after `licensePro`:

```ts
    triggerMode: "錄音方式：{{mode}}",
    toggleTriggerMode: "切換錄音方式",
```

- [ ] **Step 2.4: Add Japanese keys**

In `src/i18n/ja.ts`, inside `nav:`, add after `licensePro`:

```ts
    triggerMode: "録音方式：{{mode}}",
    toggleTriggerMode: "録音方式を切り替え",
```

- [ ] **Step 2.5: Add Korean keys**

In `src/i18n/ko.ts`, inside `nav:`, add after `licensePro`:

```ts
    triggerMode: "녹음 방식: {{mode}}",
    toggleTriggerMode: "녹음 방식 전환",
```

- [ ] **Step 2.6: Run i18n structure check**

Run: `npm run i18n:check`
Expected: PASS, all locales have identical key structures.

---

### Task 3: Add the toggle button to `QuickSettingsBar.tsx`

**Files:**

- Modify: `src/components/QuickSettingsBar.tsx`

- [ ] **Step 3.1: Import new icons and hook**

Add `TriggerToggleIcon` and `TriggerHoldIcon` to the existing `Icon` imports, and import `useHotkeySettings`:

```tsx
import {
  AutoSpaceOff,
  AutoSpaceOn,
  Check,
  ContentTooltipOff,
  ContentTooltipOn,
  CrownIcon,
  GlobeIcon,
  KeyIcon,
  Monitor,
  Moon,
  SoundOff,
  SoundOn,
  Sun,
  TriggerHoldIcon,
  TriggerToggleIcon,
  UserGuide,
  WindowAlwaysOnTop,
  WindowMinimize,
  WindowNormal,
} from "./Icon";
import { useHotkeySettings } from "../state/HotkeySettingsContext";
```

- [ ] **Step 3.2: Read trigger mode from context**

Inside `QuickSettingsBar`, after the existing store hooks, add:

```tsx
const { prefs, updatePrefs } = useHotkeySettings();
const triggerMode = prefs?.hotkey.mode ?? "toggle";
```

- [ ] **Step 3.3: Add toggle handler and icon renderer**

After the `handleThemeToggle` / `getThemeIcon` block, add:

```tsx
const handleTriggerModeToggle = () => {
  if (!prefs) return;
  const nextMode = triggerMode === "toggle" ? "hold" : "toggle";
  void updatePrefs({ ...prefs, hotkey: { ...prefs.hotkey, mode: nextMode } });
};

const getTriggerModeIcon = () => {
  switch (triggerMode) {
    case "hold":
      return <TriggerHoldIcon className="w-4 h-4" />;
    default:
      return <TriggerToggleIcon className="w-4 h-4" />;
  }
};
```

- [ ] **Step 3.4: Render the button after Auto-Space**

Insert immediately after the Auto-Space button block (after its closing `</Tooltip>`):

```tsx
{
  prefs && (
    <Tooltip
      content={t("nav.triggerMode", {
        mode: t(triggerMode === "toggle" ? "settings.recording.modeToggle" : "settings.recording.modeHold"),
      })}
      placement="bottom"
    >
      <button
        type="button"
        onClick={handleTriggerModeToggle}
        onFocus={blurOnFocus}
        onMouseDown={blurAfterClick}
        className={`${QUICK_SETTINGS_BUTTON_CLASS} text-foreground`}
        aria-label={t("nav.toggleTriggerMode")}
      >
        {getTriggerModeIcon()}
      </button>
    </Tooltip>
  );
}
```

- [ ] **Step 3.5: Verify TypeScript compiles**

Run: `npx tsc --noEmit`
Expected: No new errors.

---

### Task 4: Verify and commit

- [ ] **Step 4.1: Run formatter**

Run: `npx prettier --write src/components/Icon.tsx src/components/QuickSettingsBar.tsx src/i18n/en.ts src/i18n/zh-CN.ts src/i18n/zh-TW.ts src/i18n/ja.ts src/i18n/ko.ts`

- [ ] **Step 4.2: Run build**

Run: `npm run build`
Expected: PASS.

- [ ] **Step 4.3: Run tests**

Run: `npm run test`
Expected: PASS.

- [ ] **Step 4.4: Run i18n checks**

Run: `npm run i18n:check && npm run i18n:unused`
Expected: PASS.

- [ ] **Step 4.5: Commit**

```bash
git add src/components/Icon.tsx src/components/QuickSettingsBar.tsx src/i18n/en.ts src/i18n/zh-CN.ts src/i18n/zh-TW.ts src/i18n/ja.ts src/i18n/ko.ts
git commit -m "feat(quick-settings): add trigger mode toggle button"
```

---

## Self-Review

- **Spec coverage:** All spec requirements (inline button, new icons, Auto-Space placement, default color, tooltip with existing mode labels, i18n, no UI tests) are covered by the tasks above.
- **Placeholder scan:** No TODOs, TBDs, or vague steps.
- **Type consistency:** `HotkeyMode` type (`"toggle" | "hold"`) is already defined in `src/lib/types.ts`; the plan uses `"toggle"` and `"hold"` literals consistently.
