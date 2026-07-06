# Keyboard Shortcut Reference

A comprehensive reference for all keyboard shortcuts in the PressInsert desktop application.

> **Modifier key notation**: `Cmd/Ctrl` means `Cmd` on macOS and `Ctrl` on Windows. The application uses `metaKey` on macOS and `ctrlKey` on Windows interchangeably.

---

## 1. Global Shortcuts (OS-Registered)

These shortcuts are registered at the operating system level and work regardless of whether the app window is focused.

| Shortcut     | Action                      | Notes                                                                  |
| ------------ | --------------------------- | ---------------------------------------------------------------------- |
| `Insert`     | Activate PressInsert window | Classic trigger for full-size keyboards                                |
| `Ctrl+Alt+I` | Activate PressInsert window | Alternative trigger for keyboards without an Insert key (e.g. MacBook) |

Both shortcuts emit the same `insert_key_pressed` event, which shows the main window and captures the previous foreground window for focus restoration after insert.

---

## 2. Main Window Shortcuts

Available when the main PressInsert window is focused and no modal dialog is open. These shortcuts are ignored when the keyboard target is an editable field (INPUT, TEXTAREA, SELECT).

| Shortcut                | Action                                  | Context                                                                                |
| ----------------------- | --------------------------------------- | -------------------------------------------------------------------------------------- |
| `Cmd/Ctrl + N`          | Create new content                      | Opens the create content modal for the currently selected library                      |
| `Cmd/Ctrl + Shift + N`  | Create new library                      | Opens the create library modal                                                         |
| `Cmd/Ctrl + L`          | Toggle libraries menu                   | Dispatches `libraries-menu:toggle` event                                               |
| `Cmd/Ctrl + A`          | Select all content                      | Selects all content items in the current view (library or search results)              |
| `Cmd/Ctrl + S`          | Activate swap position mode             | Activates swap mode for the currently selected content items                           |
| `Cmd/Ctrl + R`          | Reload page                             | Reloads the webview                                                                    |
| `Cmd/Ctrl + Shift + R`  | Hard reload                             | Forces a full page reload                                                              |
| `Escape`                | Clear selection / Close license manager | Clears content selection if no modal is open; closes the license manager if it is open |
| `ArrowLeft`             | Switch to previous library              | Cycles through libraries leftward (wraps around)                                       |
| `ArrowRight`            | Switch to next library                  | Cycles through libraries rightward (wraps around)                                      |
| `Cmd/Ctrl + ArrowLeft`  | Move library left                       | Repositions the selected library to the left (non-clipboard libraries only)            |
| `Cmd/Ctrl + ArrowRight` | Move library right                      | Repositions the selected library to the right (non-clipboard libraries only)           |

---

## 3. Content List Navigation

Available when the content list is displayed and no modal is open. Ignored when focus is inside an editable field.

| Shortcut            | Action                    | Mode                                               |
| ------------------- | ------------------------- | -------------------------------------------------- |
| `ArrowUp`           | Select previous item      | Single selection (wraps to last item)              |
| `ArrowDown`         | Select next item          | Single selection (wraps to first item)             |
| `Shift + ArrowUp`   | Extend selection upward   | Range selection from anchor                        |
| `Shift + ArrowDown` | Extend selection downward | Range selection from anchor                        |
| `Home`              | Select first item         | Single selection                                   |
| `End`               | Select last item          | Single selection                                   |
| `PageUp`            | Jump up one page          | Single selection (clamps at top, does not wrap)    |
| `PageDown`          | Jump down one page        | Single selection (clamps at bottom, does not wrap) |
| `Delete`            | Delete selected content   | Opens the delete confirmation modal                |
| `Escape`            | Cancel swap mode          | Clears swap position mode when active              |

### Mouse Interactions in Content List

| Action                     | Behavior                                                                    |
| -------------------------- | --------------------------------------------------------------------------- |
| `Click`                    | Toggle single item selection                                                |
| `Ctrl/Cmd + Click`         | Toggle item in multi-selection                                              |
| `Shift + Click`            | Range selection from anchor to clicked item                                 |
| `Ctrl/Cmd + Shift + Click` | Extend range selection                                                      |
| `Middle-click`             | Quick insert content (inserts ordered selection if multiple items selected) |

---

## 4. Search Results Navigation

Available when search results are displayed. Same navigation model as the content list.

| Shortcut            | Action                        | Mode                                  |
| ------------------- | ----------------------------- | ------------------------------------- |
| `ArrowUp`           | Select previous result        | Wraps to last result                  |
| `ArrowDown`         | Select next result            | Wraps to first result                 |
| `Shift + ArrowUp`   | Extend selection upward       | Range selection                       |
| `Shift + ArrowDown` | Extend selection downward     | Range selection                       |
| `Home`              | Select first result           | Single selection                      |
| `End`               | Select last result            | Single selection                      |
| `PageUp`            | Jump up one page              | Clamps at top                         |
| `PageDown`          | Jump down one page            | Clamps at bottom                      |
| `Delete`            | Delete selected result        | Opens the delete confirmation modal   |
| `Escape`            | Cancel swap mode              | Clears swap position mode when active |
| `Space`             | Toggle item selection         | On focused result row                 |
| `Enter`             | Quick insert selected content | Triggers insert of selected content   |

---

## 5. Quick Insert Mode (Locate Mode)

Activated by pressing digit keys (`0`–`9`) when the app is in normal input mode and no editable field is focused. Each content item has a numeric Rapid ID displayed next to it.

| Shortcut                  | Action                        | Context                                                                                  |
| ------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------- |
| `0`–`9`                   | Enter / append Rapid ID digit | Starts locate mode if not active; appends to the ID buffer                               |
| `Backspace`               | Delete last digit             | Removes the last digit from the ID buffer; cancels locate mode if only one digit remains |
| `Enter`                   | Locate and insert             | Finds the content matching the entered Rapid ID and inserts it                           |
| `Escape`                  | Cancel locate mode            | Exits locate mode without inserting                                                      |
| `ArrowUp/Down/Left/Right` | Suppress navigation           | Prevents navigation while in locate mode                                                 |

Locate mode auto-resolves after a 1.5-second debounce: if the entered digits match a content item, it is automatically selected. Pressing `Enter` triggers the actual insert operation.

---

## 6. Rapid ID Expression Input Mode (Multi-ID)

Activated by pressing the combo activation key (`-` or `Subtract` on numpad) when in normal input mode. Allows composing multiple content items into a single insert operation using a multi-ID Rapid ID expression.

> The `,` (comma) key is accepted as an alternative to `+` / `Add` everywhere a separator is used below, for keyboards (e.g. most Mac laptops) that lack a dedicated `+` key.

### Combo Input State

| Shortcut                  | Action                            | Context                                                                                           |
| ------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------- |
| `-` / `Subtract`          | Activate combo mode               | Enters combo-input state from normal mode                                                         |
| `0`–`9`                   | Enter Rapid ID digit              | Appends to the ID buffer to identify a content item                                               |
| `+` / `Add` / `,`         | Commit current ID                 | Flushes the current ID buffer and confirms the item as part of the combo                          |
| `Backspace`               | Edit ID buffer / Remove last item | If buffer has digits, removes the last digit; if buffer is empty, removes the last confirmed item |
| `Enter`                   | Assemble and insert               | Flushes any pending buffer, assembles all selected items, and performs the insert                 |
| `Escape`                  | Cancel combo mode                 | Exits combo mode entirely, plays cancel sound                                                     |
| `ArrowUp/Down/Left/Right` | Suppress navigation               | Prevents navigation while in combo mode                                                           |

### Assemble State

After pressing `Enter` in combo-input, the combo enters the assemble state where the combined result is previewed.

| Shortcut          | Action            | Context                                                         |
| ----------------- | ----------------- | --------------------------------------------------------------- |
| `+` / `Add` / `,` | Add more items    | Returns to combo-input state to add more items to the combo     |
| `Enter`           | Retry insert      | Re-attempts the insert operation (useful after a failed insert) |
| `Escape`          | Cancel combo mode | Exits combo mode entirely, plays cancel sound                   |

---

## 7. Quick Insert (Enter Key)

Available in normal input mode when a content item is selected and no editable field or dialog is focused.

| Shortcut | Action                        | Context                                                                                            |
| -------- | ----------------------------- | -------------------------------------------------------------------------------------------------- |
| `Enter`  | Quick insert selected content | Inserts the currently selected content item; if multiple items are selected, inserts them in order |

---

## 8. Insert Window (Floating Window Mode)

When the PressInsert window is shown in floating/always-on-top mode via the global Insert shortcut:

| Shortcut | Action             | Context                                             |
| -------- | ------------------ | --------------------------------------------------- |
| `Escape` | Hide insert window | Hides the floating window when in normal input mode |

---

## 9. Modal Dialogs

### Universal Modal Behavior

| Shortcut | Action      | Context                      |
| -------- | ----------- | ---------------------------- |
| `Escape` | Close modal | Closes any open modal dialog |

### Delete Content Modal

| Shortcut | Action        | Context                                               |
| -------- | ------------- | ----------------------------------------------------- |
| `Escape` | Cancel delete | Closes the delete confirmation modal without deleting |

### Edit Content Modal

| Shortcut | Action                         | Context                                                        |
| -------- | ------------------------------ | -------------------------------------------------------------- |
| `Escape` | Cancel edit / Close sub-dialog | Closes inline editors (e.g. Rapid ID edit) or the modal itself |

### Settings Center Modal

| Shortcut | Action         | Context                                                  |
| -------- | -------------- | -------------------------------------------------------- |
| `Escape` | Close settings | Persists any draft changes and closes the settings modal |

---

## 10. Paste Hotkey Modes

The paste operation triggered during content insert uses a configurable hotkey mode:

| Mode         | Windows        | macOS                                        |
| ------------ | -------------- | -------------------------------------------- |
| Standard     | `Ctrl+V`       | `Cmd+V`                                      |
| Ctrl+Shift+V | `Ctrl+Shift+V` | `Cmd+Shift+Option+V` (Paste and Match Style) |

The paste hotkey mode can be configured in Settings. The Ctrl+Shift+V mode is useful for applications that intercept the standard paste shortcut.

---

## 11. Swap Position Mode

Swap mode allows repositioning content items within a library by clicking.

| Trigger                 | Action                                                     |
| ----------------------- | ---------------------------------------------------------- |
| `Cmd/Ctrl + S`          | Activate swap mode for selected items                      |
| `Click` on another item | Execute swap (single item) or group move (multi-selection) |
| `Escape`                | Cancel swap mode                                           |

In swap mode:

- **Single item swap**: Clicking another item exchanges the positions of the source and target items.
- **Multi-item group move**: Clicking a target item places all source items after the target, preserving their relative order.

---

## Keyboard Handler Priority Order

Global keyboard handlers are dispatched in priority order (highest first). A handler can stop propagation to prevent lower-priority handlers from receiving the event.

| Priority | Handler                        | Scope                                                    |
| -------- | ------------------------------ | -------------------------------------------------------- |
| 110      | Delete Content Modal           | Modal-specific Escape                                    |
| 100      | Esc Key Interceptor            | Escape key arbitration across modes                      |
| 80       | Quick Insert Window            | Escape to hide floating window                           |
| 70       | Rapid ID Expression (Multi-ID) | Multi-ID combo mode key handling                         |
| 60       | Quick Insert (Locate)          | Locate mode digit/Enter/Escape                           |
| 50       | Quick Insert Key Handler       | Enter key for quick insert                               |
| 20       | Content List / Search Results  | Navigation keys (arrows, Home, End, PageUp/Down, Delete) |
| 10       | Global App Shortcuts           | Cmd/Ctrl shortcuts, library arrow navigation             |
