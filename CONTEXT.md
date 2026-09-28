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
