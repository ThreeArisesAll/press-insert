# Tasks

- [x] Task 1: Add MapPin icon to the icons component
  - Add `MapPin` from `lucide-react` to `src/components/icons.tsx`

- [x] Task 2: Add i18n keys for swap button tooltips
  - Add keys: `contentItem.swapPosition`, `contentItem.cancelSwap`, `contentItem.swapWith` in both en and zh i18n files
  - Verify key structure consistency via `npm run i18n:check`

- [x] Task 3: Pass swap-related props through the component tree
  - Add `contentSortMode` to `ContentItemActions` or pass it separately
  - In `ContentList.tsx`, pass `contentSortMode`, and swap state/actions to `VirtualizedContentRow` → `BaseContentItem` → `BaseContentItemBody`
  - Add swap-related props to type definitions in `types.ts`: `isSwapPending`, `swapSourceContentId`, `onSwapActivate`, `onSwapExecute`
  - Add `starredCount` and `nonStarredCount` (or group counts) so the button knows when to disable

- [x] Task 4: Add swap state management to ContentList
  - Add local state `swapSourceContentId: number | null` in `ContentList.tsx`
  - Implement `onSwapActivate(contentId)` handler: set source if different, clear if same
  - Implement `onSwapExecute(targetContentId)` handler: swap positions, call `updateContentsPositionsApi`, update store, clear source
  - Implement `onCardClickForSwap(contentId)` handler for card-body click trigger during swap mode
  - Handle edge case: clobber swap pending on Escape key or modal open
  - Register the swap pending dialog state with `useModalStore` via `registerExternalDialog`/`unregisterExternalDialog` (to disable global shortcuts while swapping)

- [x] Task 5: Implement the swap button in ContentItemBody
  - Create the swap button with MapPin icon, placed between star and edit buttons
  - Conditionally render only when `contentSortMode === "manual"`
  - Apply disabled state when `starredCount <= 1` (for starred items) or `nonStarredCount <= 1` (for non-starred items)
  - Apply active/highlighted style (`bg-secondary`) when this card is the `swapSourceContentId`
  - Wire `onClick` to call `onSwapActivate` for own card, or `onSwapExecute` when swap is pending on a different card

- [x] Task 6: Wire card-body click to trigger swap execution
  - In `BaseContentItem.tsx` or `VirtualizedContentRow.tsx`, when swap pending mode is active, clicking on the card body (not action buttons) of a different item triggers `onSwapExecute`

# Task Dependencies

- Task 3 depends on Task 1 (icon)
- Task 4 depends on Task 3 (types/props)
- Task 5 depends on Task 3 (types/props) and Task 4 (swap state from ContentList)
- Task 6 depends on Task 4 (swap state from ContentList)
- Task 2 can run in parallel with all other tasks
