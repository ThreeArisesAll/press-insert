# Press Insert

Press Insert turns selected or dictated content into text delivered to the user's current application. This context distinguishes configured model connections from the one currently selected for use.

## Language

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
