# Press Insert

Press Insert turns selected content into text delivered to the user's current application. Voice input—dictation, QA, and translation—is currently unavailable; product surfaces explain that with「开发中」and do not start recording or transcription. The voice terms below name that paused design. This context also distinguishes configured model connections from the one currently selected for use.

## Language

**Preference Edit**:
A scoped change to user preferences, applied to the latest native state.
One native commit owns validation, persistence, provider-selection compensation,
runtime updates and change notification. WebViews keep pending edits as drafts;
notifications invalidate their view. Native acknowledgements and reads confirm
accepted state, ordered by an in-process revision that is not persisted.
_Avoid_: full settings snapshot save, per-window settings authority

**Library Read Model**:
The frontend's accepted library and content cache; the native database owns
persisted data. All query entry points share acceptance rules and request order
per library. Field changes made while a query is pending remain in the cache,
including edits that return to the original value;
an ambiguous absence is confirmed by a later read before accepting eviction.
Selection follows current user intent when accepted data changes.
_Avoid_: per-hook content snapshot authority, full cache overwrite

**AI Actions Draft**:
The main WebView's editable AI Actions configuration. Saves are debounced and
serialized; only the matching successful acknowledgement confirms a draft.
Load and save failures remain visible and retryable. A failed load cannot make
default configuration eligible for saving. Native configuration and credentials
retain their existing persistence and compensation ownership.
_Avoid_: dirty flag cleared on request dispatch, silent save failure

**Style Pack Edit**:
An edit to installed polishing prompts or active-pack selection, coordinated
with derived preferences under the Preference Edit lock. Pack metadata is
persisted before publication; failed preference commits restore metadata or
explicitly reconcile retained state. Assets are removed only after final
metadata is known. Runtime snapshots and exports wait for the complete commit
or compensation. Authoring drafts survive invalidation until acknowledged
or explicitly discarded after a pending save finishes. Compensation is not
crash-atomic across files.
_Avoid_: preference notification as draft reset, asset deletion before commit

**Shortcut Binding**:
The single persisted representation of a dictation, QA or translation shortcut:
one primary key plus zero or more modifiers. Dictation mode is stored separately.
At runtime the native shortcut resolver is the only place that classifies bindings
as disabled, bare Shift, a side-specific modifier, or a global key combination. Platform hooks
handle modifier-only shortcuts; the shared global-hotkey runtime handles ordinary
keys and combinations.
_Avoid_: legacy trigger field, custom combo mirror, per-listener shortcut parsing

**ASR Provider**:
A user-configurable connection that turns recorded audio into a transcript.
_Avoid_: ASR engine, speech backend, Whisper provider

**Active ASR Provider**:
The ASR Provider selected for a new dictation or QA recording session.
_Avoid_: Current Whisper, active engine

**LLM Provider**:
A user-configurable connection that supplies language-model behavior to Press Insert.
_Avoid_: LLM backend, LLM engine, Ark provider

**Active LLM Provider**:
The LLM Provider currently selected for Press Insert operations.
_Avoid_: Current Ark, active engine

**Insert Plan**:
The ordered text and file parts Press Insert intends to preview and deliver after applying multi-item joining rules.
_Avoid_: Insert payload, paste steps, multi-token payload

**Insert Session**:
An exclusive claim that prevents overlapping insertion flows from changing an external
application's focus, clipboard, or text. Quick Insert reserves it while its input
window is open and retains it through insertion cleanup; Direct Insert releases it
while awaiting template values. Dictation claims it before output.
_Avoid_: global insert lock, paste mutex

**Insert Target**:
The frozen external application identity and its terminal classification for one
insertion. Template text preparation, focus checks, and paste shortcut selection
use this same target throughout the Insert Session.
_Avoid_: current foreground app, paste destination snapshot

**QA Turn**:
One recorded question and its answer within the QA conversation. Its identity
and phase control whether recording callbacks, transcription, and answer
continuations may publish or commit. Only an accepted answer adds a completed
user and assistant pair; cancellation or failure preserves earlier pairs.
_Avoid_: QA stream, pending conversation message

**Direct Insert Template Request**:
A pending Direct Insert action that needs template values before insertion. The same
request is tracked from its trigger through the main window and template window to
its final outcome. Only one request may be pending; a new request replaces the old
one. It releases the Insert Session while waiting for values and claims it again
before insertion. Only an explicit cancel action counts as user cancellation;
unexpected loss of the template window is a system failure. A request without
a result expires five minutes after it is stored; expiry is a system failure
and releases keyboard capture.
_Avoid_: template popup, dialog request, pending template job
