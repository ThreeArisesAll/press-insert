# Custom Rapid ID Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Allow Pro users to customize the Rapid ID of content items via inline editing on the content card and an editable field in the Edit Content modal.

**Architecture:** New `update_content_rapid_id` Tauri command (following `update_content_starred` pattern) with uniqueness validation. Frontend adds inline edit on card and editable field in modal, gated by `useIsPremium()`.

**Tech Stack:** Rust (rusqlite, Tauri commands), TypeScript/React (Zustand stores, i18n)

---

## File Structure

| Action | File | Responsibility |
|--------|------|----------------|
| Modify | `src-tauri/src/database.rs` | Add `UpdateContentRapidIdInput` struct and `update_content_rapid_id` Tauri command |
| Modify | `src-tauri/src/database/content_repository.rs` | Add `update_content_rapid_id` method and async wrapper |
| Modify | `src-tauri/src/main.rs` | Register new command in invoke_handler |
| Modify | `src/api/tauri.ts` | Add `updateContentRapidId` function, extend `ContentUpdateFields` |
| Modify | `src/components/ContentList/ContentItemBody.tsx` | Replace read-only ID label with inline editable component |
| Modify | `src/components/modals/EditContentModal.tsx` | Add editable Rapid ID field |
| Modify | `src/i18n/en.ts` | Add new i18n keys |
| Modify | `src/i18n/zh.ts` | Add new i18n keys |
| Modify | `src/store/useContentStore.ts` | Ensure `updateContent` handles `rapid_id` updates |
| Test | `src-tauri/src/database.rs` (inline tests) | Rust unit tests for `update_content_rapid_id` |
| Test | `src/tests/` | Frontend tests for inline edit, modal edit, Pro gate |

---

### Task 1: Backend — Add `UpdateContentRapidIdInput` struct and `update_content_rapid_id` method

**Files:**

- Modify: `src-tauri/src/database.rs:462-470` (after `UpdateContentStarredInput`)
- Modify: `src-tauri/src/database/content_repository.rs:564-580` (after `update_content_starred`)

- [ ] **Step 1: Add `UpdateContentRapidIdInput` struct to `database.rs`**

Insert after `UpdateContentStarredInput` (line ~466):

```rust
/// Input type for updating content Rapid ID
#[derive(Debug, Deserialize)]
pub struct UpdateContentRapidIdInput {
    pub id: i64,
    pub rapid_id: i64,
}
```

- [ ] **Step 2: Add `update_content_rapid_id` method to `Database` impl in `content_repository.rs`**

Insert after `update_content_starred` method (line ~580):

```rust
    pub fn update_content_rapid_id(
        &self,
        input: UpdateContentRapidIdInput,
    ) -> SqliteResult<Content> {
        if input.rapid_id <= 0 {
            return Err(rusqlite::Error::InvalidParameterName(
                "Rapid ID must be a positive integer".to_string(),
            ));
        }

        let existing: Option<i64> = self
            .conn
            .query_row(
                "SELECT id FROM contents WHERE rapid_id = ?1 AND id != ?2",
                params![input.rapid_id, input.id],
                |row| row.get(0),
            )
            .optional()?;

        if existing.is_some() {
            return Err(rusqlite::Error::InvalidParameterName(format!(
                "Rapid ID {} is already in use",
                input.rapid_id
            )));
        }

        let now = chrono::Utc::now().timestamp();

        self.conn.execute(
            "UPDATE contents SET rapid_id = ?1, updated_at = ?2 WHERE id = ?3",
            params![input.rapid_id, now, input.id],
        )?;

        self.get_content(input.id)
    }
```

- [ ] **Step 3: Add async wrapper function in `content_repository.rs`**

Insert after `update_content_starred` async function (line ~1365):

```rust
pub async fn update_content_rapid_id(
    app_handle: AppHandle,
    input: UpdateContentRapidIdInput,
) -> Result<Content, String> {
    crate::database::with_database(&app_handle, |db| {
        db.update_content_rapid_id(input)
            .map_err(|error| format!("Failed to update content Rapid ID: {}", error))
    })
}
```

- [ ] **Step 4: Add Tauri command in `database.rs`**

Insert after `update_content_starred` command (line ~684):

```rust
#[tauri::command]
pub async fn update_content_rapid_id(
    app_handle: AppHandle,
    input: UpdateContentRapidIdInput,
) -> Result<Content, String> {
    content_repository::update_content_rapid_id(app_handle, input).await
}
```

- [ ] **Step 5: Register command in `main.rs`**

Add `database::update_content_rapid_id,` after `database::update_content_starred,` in the invoke_handler list (line ~253).

- [ ] **Step 6: Run Rust tests to verify compilation**

Run: `cargo check --manifest-path src-tauri/Cargo.toml`
Expected: Compiles without errors

- [ ] **Step 7: Commit**

```bash
git add src-tauri/src/database.rs src-tauri/src/database/content_repository.rs src-tauri/src/main.rs
git commit -m "feat(api): add update_content_rapid_id command with uniqueness validation"
```

---

### Task 2: Backend — Add Rust unit tests for `update_content_rapid_id`

**Files:**

- Modify: `src-tauri/src/database.rs` (test section at end of file)

- [ ] **Step 1: Add test for successful Rapid ID update**

Find the test section at the end of `database.rs` and add:

```rust
    #[test]
    fn update_content_rapid_id_succeeds_with_valid_unique_id() {
        let (_temp_dir, db_path) = setup_file_test_db();
        let db = open_file_test_db(&db_path);

        db.conn
            .execute(
                "INSERT INTO libraries (name, library_type, position, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params!["Test", "custom", 0_i64, 1_i64, 1_i64],
            )
            .expect("library insert");

        db.conn
            .execute(
                "INSERT INTO contents (rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, is_starred, position, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, NULL, NULL, NULL, NULL, 0, ?5, ?6, ?7)",
                params![1_i64, 1_i64, "text", "hello", 0_i64, 1_i64, 1_i64],
            )
            .expect("content insert");

        let updated = db
            .update_content_rapid_id(UpdateContentRapidIdInput { id: 1, rapid_id: 42 })
            .expect("update should succeed");

        assert_eq!(updated.rapid_id, 42);
    }
```

- [ ] **Step 2: Add test for uniqueness conflict**

```rust
    #[test]
    fn update_content_rapid_id_rejects_duplicate() {
        let (_temp_dir, db_path) = setup_file_test_db();
        let db = open_file_test_db(&db_path);

        db.conn
            .execute(
                "INSERT INTO libraries (name, library_type, position, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params!["Test", "custom", 0_i64, 1_i64, 1_i64],
            )
            .expect("library insert");

        db.conn
            .execute(
                "INSERT INTO contents (rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, is_starred, position, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, NULL, NULL, NULL, NULL, 0, ?5, ?6, ?7)",
                params![1_i64, 1_i64, "text", "first", 0_i64, 1_i64, 1_i64],
            )
            .expect("first content");

        db.conn
            .execute(
                "INSERT INTO contents (rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, is_starred, position, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, NULL, NULL, NULL, NULL, 0, ?5, ?6, ?7)",
                params![2_i64, 1_i64, "text", "second", 1_i64, 1_i64, 1_i64],
            )
            .expect("second content");

        let result = db.update_content_rapid_id(UpdateContentRapidIdInput { id: 1, rapid_id: 2 });
        assert!(result.is_err(), "should reject duplicate rapid_id");
    }
```

- [ ] **Step 3: Add test for non-positive integer rejection**

```rust
    #[test]
    fn update_content_rapid_id_rejects_non_positive() {
        let (_temp_dir, db_path) = setup_file_test_db();
        let db = open_file_test_db(&db_path);

        let result = db.update_content_rapid_id(UpdateContentRapidIdInput { id: 1, rapid_id: 0 });
        assert!(result.is_err(), "should reject zero rapid_id");

        let result = db.update_content_rapid_id(UpdateContentRapidIdInput { id: 1, rapid_id: -5 });
        assert!(result.is_err(), "should reject negative rapid_id");
    }
```

- [ ] **Step 4: Run Rust tests**

Run: `cargo test --manifest-path src-tauri/Cargo.toml -- update_content_rapid_id`
Expected: All 3 tests pass

- [ ] **Step 5: Commit**

```bash
git add src-tauri/src/database.rs
git commit -m "test(api): add unit tests for update_content_rapid_id"
```

---

### Task 3: Frontend API — Add `updateContentRapidId` and extend `ContentUpdateFields`

**Files:**

- Modify: `src/api/tauri.ts:1-160`

- [ ] **Step 1: Add `updateContentRapidId` function**

Add after the `updateContent` function (after line ~160):

```typescript
export async function updateContentRapidId(id: number, rapidId: number): Promise<Content> {
  return invoke<Content>("update_content_rapid_id", { input: { id, rapid_id: rapidId } });
}
```

- [ ] **Step 2: Extend `ContentUpdateFields` type to include `rapid_id`**

Change line ~18 from:
```typescript
type ContentUpdateFields = Partial<ContentEditableFields & Pick<Content, "is_starred" | "position">>;
```
to:
```typescript
type ContentUpdateFields = Partial<ContentEditableFields & Pick<Content, "is_starred" | "position" | "rapid_id">>;
```

- [ ] **Step 3: Handle `rapid_id` in `updateContent` function**

Add after the `position` handling block (after line ~160):

```typescript
  if (updates.rapid_id !== undefined) {
    latest = await updateContentRapidId(id, updates.rapid_id);
  }
```

- [ ] **Step 4: Commit**

```bash
git add src/api/tauri.ts
git commit -m "feat(api): add updateContentRapidId and extend ContentUpdateFields"
```

---

### Task 4: i18n — Add new keys for Rapid ID editing

**Files:**

- Modify: `src/i18n/en.ts`
- Modify: `src/i18n/zh.ts`

- [ ] **Step 1: Add keys to `en.ts`**

In the `editContent` section, add after `imagePreview: "Image preview",`:

```typescript
    rapidIdPlaceholder: "Enter Rapid ID",
    rapidIdInUse: "Rapid ID {{id}} is already in use",
    rapidIdInvalid: "Rapid ID must be a positive integer",
    rapidIdProFeature: "Custom Rapid ID is a Pro feature",
```

In the `contentItem` section, add after `toggleStarStatusTooltip: "Toggle Star Status",`:

```typescript
    clickToEditRapidId: "Click to edit Rapid ID",
```

- [ ] **Step 2: Add keys to `zh.ts`**

In the `editContent` section, add after `imagePreview: "图片预览",`:

```typescript
    rapidIdPlaceholder: "输入 Rapid ID",
    rapidIdInUse: "Rapid ID {{id}} 已被使用",
    rapidIdInvalid: "Rapid ID 必须为正整数",
    rapidIdProFeature: "自定义 Rapid ID 是 Pro 功能",
```

In the `contentItem` section, add after `toggleStarStatusTooltip: "切换星标状态",`:

```typescript
    clickToEditRapidId: "点击编辑 Rapid ID",
```

- [ ] **Step 3: Commit**

```bash
git add src/i18n/en.ts src/i18n/zh.ts
git commit -m "feat(i18n): add Rapid ID editing translation keys"
```

---

### Task 5: Content Card — Add inline Rapid ID editing

**Files:**

- Modify: `src/components/ContentList/ContentItemBody.tsx:569`

- [ ] **Step 1: Add imports for Rapid ID editing**

Add to the imports at the top of the file:
```typescript
import { useIsPremium } from "../../store/useAppStore";
import { useNotificationStore } from "../../store";
```

- [ ] **Step 2: Add inline edit state and logic inside `BaseContentItemBody`**

Inside the component, before the return statement, add:

```typescript
  const isPremium = useIsPremium();
  const [isEditingRapidId, setIsEditingRapidId] = useState(false);
  const [rapidIdInput, setRapidIdInput] = useState("");
  const rapidIdInputRef = useRef<HTMLInputElement>(null);
  const currentRapidId = getContentRapidId(content);

  const handleRapidIdClick = useCallback(() => {
    if (!isPremium) {
      useNotificationStore.getState().enqueue({
        message: t("editContent.rapidIdProFeature"),
        type: "info",
      });
      return;
    }
    setRapidIdInput(String(currentRapidId));
    setIsEditingRapidId(true);
  }, [isPremium, currentRapidId, t]);

  const handleRapidIdSubmit = useCallback(async () => {
    const trimmed = rapidIdInput.trim();
    const parsed = parseInt(trimmed, 10);

    if (!trimmed || isNaN(parsed) || parsed <= 0) {
      useNotificationStore.getState().enqueue({
        message: t("editContent.rapidIdInvalid"),
        type: "error",
      });
      return;
    }

    if (parsed === currentRapidId) {
      setIsEditingRapidId(false);
      return;
    }

    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const updated = await invoke<Content>("update_content_rapid_id", {
        input: { id: content.id, rapid_id: parsed },
      });
      const updates = { rapid_id: updated.rapid_id, updated_at: updated.updated_at };
      actions.onEdit;
      setIsEditingRapidId(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      useNotificationStore.getState().enqueue({
        message: message.includes("already in use") ? t("editContent.rapidIdInUse", { id: parsed }) : message,
        type: "error",
      });
    }
  }, [rapidIdInput, currentRapidId, content.id, t]);

  const handleRapidIdKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        handleRapidIdSubmit();
      } else if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setIsEditingRapidId(false);
      }
    },
    [handleRapidIdSubmit],
  );

  const handleRapidIdBlur = useCallback(() => {
    handleRapidIdSubmit();
  }, [handleRapidIdSubmit]);

  const handleRapidIdInputChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const value = e.target.value.replace(/[^0-9]/g, "");
    setRapidIdInput(value);
  }, []);
```

Note: The `Content` type import is already present in the file.

- [ ] **Step 3: Replace the read-only ID label with conditional rendering**

Replace the existing ID label div (line ~569):
```tsx
        <div ref={contextMenuAnchorRef} className={idLabelClassName}>
          {getContentRapidId(content)}
        </div>
```

With:
```tsx
        <div ref={contextMenuAnchorRef} className={idLabelClassName}>
          {isEditingRapidId ? (
            <input
              ref={rapidIdInputRef}
              type="text"
              value={rapidIdInput}
              onChange={handleRapidIdInputChange}
              onKeyDown={handleRapidIdKeyDown}
              onBlur={handleRapidIdBlur}
              className="w-full h-full bg-transparent text-center outline-none text-sm font-semibold"
              autoFocus
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
            />
          ) : (
            <span
              className="cursor-pointer"
              onClick={handleRapidIdClick}
              title={t("contentItem.clickToEditRapidId")}
            >
              {currentRapidId}
            </span>
          )}
        </div>
```

- [ ] **Step 4: Add useEffect to auto-focus the input when editing starts**

After the state declarations, add:

```typescript
  useEffect(() => {
    if (isEditingRapidId && rapidIdInputRef.current) {
      rapidIdInputRef.current.focus();
      rapidIdInputRef.current.select();
    }
  }, [isEditingRapidId]);
```

- [ ] **Step 5: Verify the app compiles**

Run: `npm run build`
Expected: Build succeeds

- [ ] **Step 6: Commit**

```bash
git add src/components/ContentList/ContentItemBody.tsx
git commit -m "feat(ui): add inline Rapid ID editing on content card"
```

---

### Task 6: Edit Content Modal — Add editable Rapid ID field

**Files:**

- Modify: `src/components/modals/EditContentModal.tsx`

- [ ] **Step 1: Add `rapidIdInput` to `EditFormState`**

In the `EditFormState` type (line ~29), add:
```typescript
  rapidIdInput: string;
```

In `EMPTY_FORM_STATE` (line ~50), add:
```typescript
  rapidIdInput: "",
```

- [ ] **Step 2: Update `buildFormState` to include `rapidIdInput`**

In the `buildFormState` function (line ~61), add to the `baseState`:
```typescript
rapidIdInput: String(getContentRapidId(content)),
```

- [ ] **Step 3: Add `useIsPremium` import and hook**

Add to imports:
```typescript
import { useIsPremium } from "../../store/useAppStore";
```

Inside the component, add:
```typescript
  const isPremium = useIsPremium();
```

- [ ] **Step 4: Replace the read-only Rapid ID display with editable input**

Replace the current Rapid ID display (line ~565):
```tsx
          <span className="ml-auto text-sm text-foreground-variant">
            {t("editContent.rapidId")}: {getContentRapidId(editingContent)}
          </span>
```

With:
```tsx
          <span className="ml-auto text-sm text-foreground-variant flex items-center gap-1.5">
            {t("editContent.rapidId")}:
            {isPremium ? (
              <input
                type="text"
                value={rapidIdInput}
                onChange={(e) => {
                  const value = e.target.value.replace(/[^0-9]/g, "");
                  setRapidIdInput(value);
                }}
                placeholder={t("editContent.rapidIdPlaceholder")}
                className="w-20 px-1.5 py-0.5 rounded-md bg-background text-sm text-foreground text-center outline-none focus:ring-1 focus:ring-primary perfect-flat"
              />
            ) : (
              <span>{getContentRapidId(editingContent)}</span>
            )}
          </span>
```

- [ ] **Step 5: Add Rapid ID update logic to `handleSave`**

In the `handleSave` callback, after the existing `try {` block and before the `updateInput` construction, add Rapid ID validation and update:

After `const updateInput = buildUpdateInput(...)` and the existing `invoke("update_content", ...)`, but before the tags handling, add the Rapid ID update:

```typescript
      let updatedWithRapidId = updatedWithTags;
      if (isPremium) {
        const parsedRapidId = parseInt(rapidIdInput.trim(), 10);
        const currentRapidId = getContentRapidId(editingContent);
        if (!isNaN(parsedRapidId) && parsedRapidId > 0 && parsedRapidId !== currentRapidId) {
          if (isDesktopApp) {
            try {
              const rapidIdResult = await invoke<Content>("update_content_rapid_id", {
                input: { id: editingContentId, rapid_id: parsedRapidId },
              });
              updatedWithRapidId = { ...updatedWithRapidId, rapid_id: rapidIdResult.rapid_id, updated_at: rapidIdResult.updated_at };
            } catch (error) {
              const message = error instanceof Error ? error.message : String(error);
              useNotificationStore.getState().enqueue({
                message: message.includes("already in use") ? t("editContent.rapidIdInUse", { id: parsedRapidId }) : message,
                type: "error",
              });
              return;
            }
          } else {
            updatedWithRapidId = { ...updatedWithRapidId, rapid_id: parsedRapidId, updated_at: Date.now() };
          }
        } else if (rapidIdInput.trim() && (isNaN(parsedRapidId) || parsedRapidId <= 0)) {
          useNotificationStore.getState().enqueue({
            message: t("editContent.rapidIdInvalid"),
            type: "error",
          });
          return;
        }
      }
```

Then update the `updates` object to include `rapid_id`:
```typescript
      const updates = {
        text_value: updatedWithRapidId.text_value,
        image_path: updatedWithRapidId.image_path,
        video_path: updatedWithRapidId.video_path,
        audio_path: updatedWithRapidId.audio_path,
        note_text: updatedWithRapidId.note_text,
        tags: updatedWithRapidId.tags,
        rapid_id: updatedWithRapidId.rapid_id,
        updated_at: updatedWithRapidId.updated_at,
      };
```

- [ ] **Step 6: Add `rapidIdInput` to the `handleSave` dependency array**

Add `rapidIdInput` and `isPremium` to the dependency array of `handleSave`.

- [ ] **Step 7: Verify the app compiles**

Run: `npm run build`
Expected: Build succeeds

- [ ] **Step 8: Commit**

```bash
git add src/components/modals/EditContentModal.tsx
git commit -m "feat(ui): add editable Rapid ID field in Edit Content modal"
```

---

### Task 7: Content Store — Handle `rapid_id` in `updateContent`

**Files:**

- Modify: `src/store/useContentStore.ts`

- [ ] **Step 1: Verify `updateContent` handles `rapid_id`**

The `updateContent` method in `useContentStore` uses `Partial<Content>` for updates, which already includes `rapid_id`. The method should spread the updates onto the content item. Verify this works by checking the implementation — it should already handle any `Partial<Content>` field including `rapid_id`.

If the implementation uses explicit field mapping, add `rapid_id` to the mapped fields.

- [ ] **Step 2: Commit (if changes were needed)**

```bash
git add src/store/useContentStore.ts
git commit -m "fix(store): ensure rapid_id is handled in updateContent"
```

---

### Task 8: Frontend Tests — Card inline Rapid ID editing

**Files:**

- Create: `src/tests/ContentItemBody.rapidId.test.tsx`

- [ ] **Step 1: Write test file**

```typescript
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import type { Content } from "../types";

const mockEnqueue = vi.fn();
const mockInvoke = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({ invoke: (...args: unknown[]) => mockInvoke(...args), convertFileSrc: (p: string) => p }));
vi.mock("../utils/tauriEnvironment", () => ({ isTauriEnvironment: () => true }));
vi.mock("../store/useAppStore", () => ({
  useIsPremium: () => true,
}));
vi.mock("../store", () => ({
  useModalStore: vi.fn(() => ({
    isEditContentModalOpen: false,
    editingContentId: null,
    closeEditContentModal: vi.fn(),
  })),
  useContentStore: vi.fn(() => ({
    contents: [],
    updateContent: vi.fn(),
  })),
  useAppStore: vi.fn(() => ({
    updateContent: vi.fn(),
  })),
  useNotificationStore: { getState: () => ({ enqueue: mockEnqueue }) },
}));

const baseContent: Content = {
  id: 1,
  rapid_id: 42,
  library_id: 1,
  content_type: "text",
  text_value: "hello",
  image_path: null,
  video_path: null,
  audio_path: null,
  note_text: null,
  tags: [],
  is_starred: false,
  position: 0,
  created_at: 1,
  updated_at: 1,
};

describe("ContentItemBody Rapid ID inline edit", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("shows Rapid ID as clickable text", async () => {
    const { BaseContentItemBody } = await import("../components/ContentList/ContentItemBody");
    render(
      <BaseContentItemBody
        content={baseContent}
        isSelected={false}
        idLabelClassName="test-id-label"
        actions={{
          onToggleStar: vi.fn(),
          onEdit: vi.fn(),
          onInsert: vi.fn(),
          onMove: vi.fn(),
          onDelete: vi.fn(),
          onApplyAiResult: vi.fn(),
        }}
        showContentItemTooltip={false}
        aiEngineConfig={{ provider: "openai", model: "gpt-4", apiKey: "", customFunctions: [], promptTemplates: [] }}
        showActionButtons={true}
        starActionTargetContentIds={[]}
        resolveStarActionLabel={() => ""}
      />,
    );

    expect(screen.getByText("42")).toBeInTheDocument();
  });

  it("shows notification for Free users when clicking Rapid ID", async () => {
    vi.doMock("../store/useAppStore", () => ({ useIsPremium: () => false }));
    const { BaseContentItemBody } = await import("../components/ContentList/ContentItemBody");

    render(
      <BaseContentItemBody
        content={baseContent}
        isSelected={false}
        idLabelClassName="test-id-label"
        actions={{
          onToggleStar: vi.fn(),
          onEdit: vi.fn(),
          onInsert: vi.fn(),
          onMove: vi.fn(),
          onDelete: vi.fn(),
          onApplyAiResult: vi.fn(),
        }}
        showContentItemTooltip={false}
        aiEngineConfig={{ provider: "openai", model: "gpt-4", apiKey: "", customFunctions: [], promptTemplates: [] }}
        showActionButtons={true}
        starActionTargetContentIds={[]}
        resolveStarActionLabel={() => ""}
      />,
    );

    fireEvent.click(screen.getByText("42"));
    expect(mockEnqueue).toHaveBeenCalledWith(
      expect.objectContaining({ type: "info" }),
    );
  });
});
```

- [ ] **Step 2: Run the tests**

Run: `npm run test -- --run ContentItemBody.rapidId`
Expected: Tests pass

- [ ] **Step 3: Commit**

```bash
git add src/tests/ContentItemBody.rapidId.test.tsx
git commit -m "test(ui): add tests for inline Rapid ID editing on content card"
```

---

### Task 9: Frontend Tests — Edit Content Modal Rapid ID field

**Files:**

- Create: `src/tests/EditContentModal.rapidId.test.tsx`

- [ ] **Step 1: Write test file**

```typescript
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "./testUtils";
import { invoke } from "@tauri-apps/api/core";
import { EditContentModal } from "../components/modals/EditContentModal";
import type { Content } from "../types";

const closeEditContentModal = vi.fn();
const updateContent = vi.fn();
const updateAppContent = vi.fn();

const baseContent: Content = {
  id: 7,
  rapid_id: 7,
  library_id: 1,
  content_type: "text",
  text_value: "hello",
  image_path: null,
  video_path: null,
  audio_path: null,
  note_text: null,
  tags: [],
  is_starred: false,
  position: 7,
  created_at: 1,
  updated_at: 1,
};

const modalState = { isEditContentModalOpen: true, closeEditContentModal, editingContentId: 7 };
const contentStoreState = { contents: [baseContent], updateContent };
const appStoreState = { updateContent: updateAppContent };

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(), convertFileSrc: (p: string) => p }));
vi.mock("../utils/tauriEnvironment", () => ({ isTauriEnvironment: () => true }));
vi.mock("../store/useAppStore", () => ({ useIsPremium: () => true }));
vi.mock("../store", () => ({
  useModalStore: vi.fn(() => modalState),
  useContentStore: vi.fn((selector?: any) => selector ? selector(contentStoreState) : contentStoreState),
  useAppStore: vi.fn((selector?: any) => selector ? selector(appStoreState) : appStoreState),
  useNotificationStore: { getState: () => ({ enqueue: vi.fn() }) },
}));

describe("EditContentModal Rapid ID field", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders Rapid ID input for Pro users", () => {
    render(<EditContentModal />);
    expect(screen.getByPlaceholderText("Enter Rapid ID")).toBeInTheDocument();
  });

  it("calls update_content_rapid_id on save when Rapid ID changed", async () => {
    const mockUpdated = { ...baseContent, rapid_id: 99, updated_at: 2 };
    vi.mocked(invoke)
      .mockResolvedValueOnce({ ...baseContent, text_value: "hello", updated_at: 2 })
      .mockResolvedValueOnce({ content: mockUpdated, truncated_tags: [] })
      .mockResolvedValueOnce(mockUpdated);

    render(<EditContentModal />);

    const input = screen.getByPlaceholderText("Enter Rapid ID");
    fireEvent.change(input, { target: { value: "99" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(invoke).toHaveBeenCalledWith("update_content_rapid_id", {
        input: { id: 7, rapid_id: 99 },
      });
    });
  });
});
```

- [ ] **Step 2: Run the tests**

Run: `npm run test -- --run EditContentModal.rapidId`
Expected: Tests pass

- [ ] **Step 3: Commit**

```bash
git add src/tests/EditContentModal.rapidId.test.tsx
git commit -m "test(ui): add tests for Rapid ID field in Edit Content modal"
```

---

### Task 10: Integration verification

- [ ] **Step 1: Run full Rust test suite**

Run: `cargo test --manifest-path src-tauri/Cargo.toml`
Expected: All tests pass

- [ ] **Step 2: Run full frontend test suite**

Run: `npm run test -- --run`
Expected: All tests pass

- [ ] **Step 3: Run frontend build**

Run: `npm run build`
Expected: Build succeeds

- [ ] **Step 4: Manual smoke test with `npm run tauri:dev`**

- Click a content card's Rapid ID → should enter edit mode (Pro) or show notification (Free)
- Type a new number and press Enter → should update
- Type a duplicate number → should show error notification
- Open Edit Content modal → should show editable Rapid ID field (Pro) or read-only (Free)
- Save with changed Rapid ID → should persist
