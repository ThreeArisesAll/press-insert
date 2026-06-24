# Quick Settings Bar Capsule Toggle Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a new button to the Quick Settings Bar that toggles the `showCapsule` recording overlay preference.

**Architecture:** Inline the button inside `QuickSettingsBar.tsx` next to the Trigger Mode toggle button, using the existing `useHotkeySettings()` context to read and write `prefs.showCapsule`.

**Tech Stack:** React, TypeScript, Tailwind CSS, Tauri IPC (via `HotkeySettingsContext`).

---

## File Structure

| File                                  | Change | Responsibility                                           |
| ------------------------------------- | ------ | -------------------------------------------------------- |
| `src/components/Icon.tsx`             | Modify | Add `CapsuleIcon` SVG component (rounded pill shape).    |
| `src/components/QuickSettingsBar.tsx` | Modify | Add the Capsule toggle button, read/write `showCapsule`. |
| `src/i18n/en.ts`                      | Modify | Add `nav.capsule` and `nav.toggleCapsule` keys.          |
| `src/i18n/zh-CN.ts`                   | Modify | Add Simplified Chinese translations.                     |
| `src/i18n/zh-TW.ts`                   | Modify | Add Traditional Chinese translations.                    |
| `src/i18n/ja.ts`                      | Modify | Add Japanese translations.                               |
| `src/i18n/ko.ts`                      | Modify | Add Korean translations.                                 |

---

### Task 1: Add the Capsule icon to `Icon.tsx`

**Files:**

- Modify: `src/components/Icon.tsx`

- [ ] **Step 1.1: Add `CapsuleIcon`**

Insert near the other icon exports (e.g. after `TriggerHoldIcon`):

```tsx
export const CapsuleIcon: React.FC<{ className?: string }> = ({ className = "w-5 h-5" }) => (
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
    <rect x="3" y="8" width="18" height="8" rx="4" />
  </svg>
);
```

- [ ] **Step 1.2: Verify TypeScript compiles**

Run: `npx tsc --noEmit`
Expected: No new errors from `Icon.tsx`.

---

### Task 2: Add i18n keys

**Files:**

- Modify: `src/i18n/en.ts`, `src/i18n/zh-CN.ts`, `src/i18n/zh-TW.ts`, `src/i18n/ja.ts`, `src/i18n/ko.ts`

- [ ] **Step 2.1: Add English keys**

In `src/i18n/en.ts`, inside `nav:`, add after `toggleTriggerMode`:

```ts
    capsule: "Capsule: {{mode}}",
    toggleCapsule: "Toggle Capsule",
```

- [ ] **Step 2.2: Add Simplified Chinese keys**

In `src/i18n/zh-CN.ts`, inside `nav:`, add after `toggleTriggerMode`:

```ts
    capsule: "胶囊：{{mode}}",
    toggleCapsule: "切换胶囊悬浮窗",
```

- [ ] **Step 2.3: Add Traditional Chinese keys**

In `src/i18n/zh-TW.ts`, inside `nav:`, add after `toggleTriggerMode`:

```ts
    capsule: "膠囊：{{mode}}",
    toggleCapsule: "切換膠囊懸浮窗",
```

- [ ] **Step 2.4: Add Japanese keys**

In `src/i18n/ja.ts`, inside `nav:`, add after `toggleTriggerMode`:

```ts
    capsule: "カプセル：{{mode}}",
    toggleCapsule: "カプセル表示を切り替え",
```

- [ ] **Step 2.5: Add Korean keys**

In `src/i18n/ko.ts`, inside `nav:`, add after `toggleTriggerMode`:

```ts
    capsule: "캡슐: {{mode}}",
    toggleCapsule: "캡슐 표시 전환",
```

- [ ] **Step 2.6: Run i18n structure check**

Run: `npm run i18n:check`
Expected: PASS, all locales have identical key structures.

---

### Task 3: Add the Capsule toggle button to `QuickSettingsBar.tsx`

**Files:**

- Modify: `src/components/QuickSettingsBar.tsx`

- [ ] **Step 3.1: Import the new icon**

Add `CapsuleIcon` to the existing `Icon` imports:

```tsx
import {
  AutoSpaceOff,
  AutoSpaceOn,
  CapsuleIcon,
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
```

- [ ] **Step 3.2: Add the toggle handler**

After the `handleTriggerModeToggle` block, add:

```tsx
const handleCapsuleToggle = () => {
  if (!prefs) return;
  void updatePrefs({ ...prefs, showCapsule: !prefs.showCapsule });
};
```

- [ ] **Step 3.3: Render the button after the Trigger Mode button**

Insert immediately after the Trigger Mode button block (after its closing `</Tooltip>`):

```tsx
{
  prefs && (
    <Tooltip content={t("nav.capsule", { mode: t(prefs.showCapsule ? "common.on" : "common.off") })} placement="bottom">
      <button
        type="button"
        onClick={handleCapsuleToggle}
        onFocus={blurOnFocus}
        onMouseDown={blurAfterClick}
        className={`${QUICK_SETTINGS_BUTTON_CLASS} ${prefs.showCapsule ? "text-primary" : "text-foreground"}`}
        aria-label={t("nav.toggleCapsule")}
      >
        <CapsuleIcon className="w-4 h-4" />
      </button>
    </Tooltip>
  );
}
```

- [ ] **Step 3.4: Verify TypeScript compiles**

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
git commit -m "feat(quick-settings): add capsule toggle button"
```

---

## Self-Review

- **Spec coverage:** All spec requirements (new icon, inline button, Trigger Mode placement, on/off highlighting, tooltip, i18n, no UI tests) are covered by the tasks above.
- **Placeholder scan:** No TODOs, TBDs, or vague steps.
- **Type consistency:** `prefs.showCapsule` is typed as `boolean` in `UserPreferences`; the plan uses it consistently.
