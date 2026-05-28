---
alwaysApply: true
scene: git_message
---

## Commit Message Generation Rules

Generate strict Conventional Commits messages using the pattern: `type(scope): description`.

### Commit types (pick exactly one)

- `feat`: new feature for the user, not a new build script
- `fix`: bug fix for the user, not a fix to a build script
- `docs`: changes to documentation
- `style`: formatting, missing semicolons, etc; no production code change
- `refactor`: refactoring production code, e.g. renaming a variable
- `perf`: a code change that improves performance
- `test`: adding missing tests, refactoring tests; no production code change
- `build`: changes that affect the build system or external dependencies
- `ci`: changes to CI configuration files and scripts
- `chore`: updating grunt tasks etc; no production code change
- `revert`: reverts a previous commit

### Scope (optional, lowercase)

Use a single noun representing the affected module or component, e.g. `modal`, `api`, `auth`, `ui`.

### Subject line (header)

- Capitalize the first word after scope
- Use **imperative present tense**: "change", not "changed" or "changes"
- Keep under 72 characters, preferably under 50
- No period at the end
- State what the change **does**, not why or how

### Body

- Separate from header by one blank line
- **Use imperative present tense**: "Remove", "Fix", "Simplify", "Update", "Bump"
- Capitalize the first word of each entry
- Entries are **comma-separated**, use no bullets, dashes, or other markers
- Each entry describes a concrete action on a specific code element: component, prop, variable, file, dependency, config
- **Omit** articles (the, a, an) unless essential for clarity
- **Omit** motivation, context, or reasoning — describe only what changed
- Group related changes into the same entry rather than listing each individually with repetitions
- Add a period at the end of the body

### Full example

```
refactor(modal): replace InputWithExpandButton with native input for note fields

Remove unused InputWithExpandButton component, simplify MediaContentField by removing source prop, clean up dependency arrays and object trailing commas across modal components.
```
