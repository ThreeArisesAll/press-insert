# Custom Rapid ID Design

## Summary

Allow users to customize the Rapid ID of content items through two interaction points: inline editing on the content card and an editable field in the Edit Content modal. The feature is restricted to Pro license users.

## Requirements

- Rapid ID remains a positive integer (no alphanumeric support)
- Two editing entry points: content card inline edit + Edit Content modal field
- Uniqueness validation enforced by the backend
- Pro license gate: Free users see a notification when attempting to edit
- No modification history tracking (consistent with other editable fields)

## Architecture

### Backend (Rust)

New Tauri command following the existing pattern of `update_content_starred` / `update_content_position`:

**Data structure:**
```rust
#[derive(Debug, Deserialize)]
pub struct UpdateContentRapidIdInput {
    pub id: i64,
    pub rapid_id: i64,
}
```

**`update_content_rapid_id` method** in `content_repository.rs`:

1. Validate `rapid_id > 0` (reject non-positive integers)
2. Check uniqueness: `SELECT id FROM contents WHERE rapid_id = ?1 AND id != ?2`
3. On conflict, return error: `"Rapid ID {value} is already in use"`
4. Update: `UPDATE contents SET rapid_id = ?1, updated_at = ?2 WHERE id = ?3`
5. Return updated `Content`

**Tauri command** in `database.rs`:
```rust
#[tauri::command]
pub async fn update_content_rapid_id(
    app_handle: AppHandle,
    input: UpdateContentRapidIdInput,
) -> Result<Content, String>
```

Register in `main.rs` `invoke_handler`.

### Frontend API Layer

Add to `src/api/tauri.ts`:
```typescript
export async function updateContentRapidId(id: number, rapidId: number): Promise<Content> {
  return invoke<Content>("update_content_rapid_id", { input: { id, rapid_id: rapidId } });
}
```

Extend `ContentUpdateFields` with `rapid_id?: number` and handle it in `updateContent()` by calling `updateContentRapidId()`.

### Content Card — Inline Edit

In `ContentItemBody.tsx`, replace the read-only ID label with an interactive component:

- **Default state**: Display Rapid ID number with `cursor-pointer` and hover effect
- **On click (Pro)**: Replace with `<input type="text">`, auto-focus, select current value
- **On click (Free)**: Show notification "Custom Rapid ID is a Pro feature"
- **Input rules**: Only positive integers; auto-filter non-digit characters
- **Confirm**: Enter key or blur commits the change (skip if unchanged)
- **Cancel**: Esc key restores original value
- **Conflict**: Backend error displayed via notification, input stays in edit mode

### Edit Content Modal — Rapid ID Field

In `EditContentModal.tsx`, replace the read-only Rapid ID display with an editable input:

- Add `rapidIdInput: string` to `EditFormState`
- Render as a small input field inline with the content type label row
- Input validation: positive integers only
- On save: if `rapidIdInput` differs from current value, call `updateContentRapidId`
- Pro gate: Free users see read-only display

### Pro License Gate

- Use existing license state from `useAppStore`
- Free users: clicking card ID or modal ID field shows a notification
- Pro users: normal edit flow

### i18n Keys

| Key | English | Chinese |
|-----|---------|---------|
| `editContent.rapidIdPlaceholder` | Enter Rapid ID | 输入 Rapid ID |
| `editContent.rapidIdInUse` | Rapid ID {{id}} is already in use | Rapid ID {{id}} 已被使用 |
| `editContent.rapidIdInvalid` | Rapid ID must be a positive integer | Rapid ID 必须为正整数 |
| `editContent.rapidIdProFeature` | Custom Rapid ID is a Pro feature | 自定义 Rapid ID 是 Pro 功能 |
| `contentItem.clickToEditRapidId` | Click to edit Rapid ID | 点击编辑 Rapid ID |

### Testing

**Rust unit tests** (in `database.rs`):

- Normal update succeeds
- Uniqueness conflict returns error
- Non-positive integer rejected
- Update returns correct Content with new rapid_id

**Frontend unit tests**:

- Card inline edit: enter edit mode, submit, cancel, conflict handling
- Modal Rapid ID field: input validation, save with Rapid ID change
- Pro gate: Free user blocked with notification
- `updateContent` API: correctly calls `updateContentRapidId` when `rapid_id` field present

## Scope

- In scope: backend command, frontend API, card inline edit, modal edit field, Pro gate, i18n, tests
- Out of scope: alphanumeric IDs, modification history, batch Rapid ID editing, Rapid ID format customization
