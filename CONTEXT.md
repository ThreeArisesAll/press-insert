# Press Insert

Press Insert turns selected or dictated content into text delivered to the user's current application. This context distinguishes configured model connections from the one currently selected for use.

## Language

**LLM Provider**:
A user-configurable connection that supplies language-model behavior to Press Insert.
_Avoid_: LLM backend, LLM engine, Ark provider

**Active LLM Provider**:
The LLM Provider currently selected for Press Insert operations.
_Avoid_: Current Ark, active engine

**Insert Plan**:
The ordered text and file parts Press Insert intends to preview and deliver after applying multi-item joining rules.
_Avoid_: Insert payload, paste steps, multi-token payload
