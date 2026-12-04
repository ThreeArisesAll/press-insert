# Findings

- Only two media preview markers use ring-2/ring-zinc-900.
- perfect-flat is an opt-in focus-only reset and includes invalid CSS ring: 0.
- Existing blur animations must remain intact; do not disable filter globally.
- Pill outline is a semantic name for ordinary border styling.
- Native windows already disable shadows. No backend changes are needed.

- Tailwind 3 official configuration documents corePlugins disabling: https://v3.tailwindcss.com/docs/configuration; installed 3.4.19 types confirm all selected keys.
- Disabled shadow, ring, and outline core plugins; no global filter reset, preserving blur animations.
- Impeccable detector reported four pre-existing warnings: bounce easing, selection border-l-4, and two height transitions. They are outside this scope.
