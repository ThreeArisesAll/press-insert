# Content Card Swap Position Spec

## Why

Users need a direct way to manually reorder content cards without drag-and-drop complexity. A "swap position" button provides a simple two-click interaction to exchange positions between any two content cards.

## What Changes

- Add a "Swap Position" button (location/pin icon) to the action button group in each content card
- Implement two-click swap UX: click one card's swap button to activate swap mode, click another to complete the swap
- Disable swap button when only one content item exists in the card's star group (starred/non-starred groups counted independently)
- Show swap button only when sort mode is "manual"; hide it for all other sort modes
- Persist swapped positions to the backend and update the store immediately

## Impact

- Affected specs: none
- Affected code: `ContentItemBody.tsx`, `ContentList.tsx`, `types.ts`, `icons.tsx`, i18n files

## ADDED Requirements

### Requirement: Swap Position Button Visibility

The system SHALL display a "Swap Position" action button on each content card **only when** the current sort mode is `"manual"`. In all other sort modes (`"content-type"`, `"rapid-id"`, `"content"`), the swap button SHALL be hidden.

#### Scenario: Manual sort mode — button visible

- **WHEN** the content sort mode is `"manual"`
- **THEN** every content card SHALL show the swap button in its action button group

#### Scenario: Non-manual sort mode — button hidden

- **WHEN** the content sort mode is `"content-type"`, `"rapid-id"`, or `"content"`
- **THEN** the swap button SHALL NOT be visible on any content card

### Requirement: Swap Button Layout Position

The swap button SHALL be placed immediately to the right of the star/favorite button in the action button group, i.e., between the star button and the edit button.

#### Scenario: Button order

- **WHEN** a content card renders its action buttons
- **THEN** the button order SHALL be: Star → Swap → Edit → Move → AI Actions → Delete

### Requirement: Swap Button Icon

The swap button SHALL use a location/pin icon (e.g., `MapPin` from lucide-react) as its visual indicator.

#### Scenario: Icon display

- **WHEN** the swap button renders
- **THEN** it SHALL display the MapPin icon

### Requirement: Swap Button Disabled State

The swap button SHALL be disabled when the content card's group (starred or non-starred) contains only one item. Starred and non-starred groups SHALL be counted independently.

#### Scenario: Single item in group — disabled

- **WHEN** the content list has exactly one starred item and the swap button is on that starred card
- **THEN** the swap button SHALL be disabled and display a disabled visual style (reduced opacity, `cursor-not-allowed`)

#### Scenario: Two starred items — enabled

- **WHEN** the content list has two starred items
- **THEN** the swap buttons on both starred cards SHALL be enabled

#### Scenario: One starred + one non-starred — both disabled

- **WHEN** the content list has one starred item and one non-starred item
- **THEN** the swap buttons on both cards SHALL be disabled (each group has only 1 item)

### Requirement: Swap Activation

Clicking an enabled swap button SHALL enter "swap pending" mode. In this mode, the clicked button SHALL be highlighted with the secondary color to indicate it is the active swap source.

#### Scenario: Activate swap mode

- **WHEN** a user clicks an enabled swap button on content A
- **THEN** the system SHALL enter "swap pending" mode with content A as the source, and content A's swap button SHALL render with the secondary background color

#### Scenario: Cancel swap mode by clicking same button again

- **WHEN** the user clicks the same swap button again while in swap pending mode
- **THEN** the system SHALL exit swap pending mode and the button SHALL return to its default style

### Requirement: Swap Execution

When swap pending mode is active, clicking another content card's swap button, or clicking on another content card body itself, SHALL complete the position swap between the source content and the target content. The selected/unselected state of either content item SHALL NOT affect the swap operation in any way.

#### Scenario: Swap via button click

- **WHEN** swap pending mode is active with source content A, and the user clicks the swap button on content B (where B ≠ A)
- **THEN** the positions of A and B SHALL be swapped, the backend SHALL be updated via `updateContentsPositions`, the store SHALL be updated immediately, and swap pending mode SHALL be exited

#### Scenario: Swap via card click

- **WHEN** swap pending mode is active with source content A, and the user clicks on the card body of content B (where B ≠ A)
- **THEN** the positions of A and B SHALL be swapped, the backend SHALL be updated, the store SHALL be updated immediately, and swap pending mode SHALL be exited

#### Scenario: Swap with same item

- **WHEN** swap pending mode is active with source content A, and the user clicks the swap button on content A again
- **THEN** swap pending mode SHALL be cancelled (same as cancel behavior)

#### Scenario: Swap when one or both items are selected

- **WHEN** one or both of the swapped content items are currently selected
- **THEN** the swap SHALL still execute successfully and the selection state SHALL be preserved (i.e., selections follow the content IDs, not positions)

### Requirement: Position Persistence

After a successful swap, the updated positions SHALL be persisted to the backend via the existing `updateContentsPositions` API, and the store SHALL be updated so the UI reflects the new order immediately.

#### Scenario: Data persistence

- **WHEN** two content items are swapped and positions are updated in the store
- **THEN** the backend update SHALL succeed, and a page refresh SHALL show the items in their new positions

### Requirement: Swap Button Tooltip

The swap button SHALL have a tooltip. When in swap pending mode with a source content selected, the tooltip on other cards SHALL change to indicate the swap target action.

#### Scenario: Default tooltip

- **WHEN** no swap pending mode is active
- **THEN** the swap button tooltip SHALL display "Swap position"

#### Scenario: Pending mode tooltip on source

- **WHEN** a card is the active swap source
- **THEN** its swap button tooltip SHALL display "Cancel swap"

#### Scenario: Pending mode tooltip on target

- **WHEN** swap pending mode is active and a different card is hovered
- **THEN** its swap button tooltip SHALL display "Swap with [source content preview]"
