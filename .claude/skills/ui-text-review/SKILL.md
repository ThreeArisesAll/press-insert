---
name: ui-text-review
description: >
  Review all visible UI text in a file for authentic American English conventions.
  Use this skill whenever the user asks to review, audit, check, or analyze UI text
  for language quality, fluency, natural phrasing, or American English compliance.
  Triggers on requests like "check this file for awkward English", "review UI text",
  "audit text for American English", "verify all UI strings are natural English".
triggers:
  - "review UI text"
  - "check.*english"
  - "audit.*text"
  - "american english"
  - "check.*fluency"
  - "review.*strings"
  - "verify.*phrasing"
  - "flag.*awkward"
  - "check.*idiomatic"
---

# UI Text American English Review

## Purpose

Perform a thorough, line-by-line analysis of all user-facing UI text in a file to verify adherence to authentic American English conventions. This skill ensures all visible text—labels, buttons, menus, tooltips, error messages, placeholders, and any other user-facing strings—sounds natural to a native American English speaker.

## When to Use This Skill

Invoke this skill when the user:

- Wants to review UI text in a file for American English quality
- Asks to "check for awkward English" or "audit text"
- Requests verification that all UI strings are fluent
- Asks to "review for Britishisms" or "verify idiomatic phrasing"
- Wants a structured analysis of UI copy quality

## What This Skill Checks

### American English Conventions

| Category                 | Issues to Flag                 | Examples                                                               |
| ------------------------ | ------------------------------ | ---------------------------------------------------------------------- |
| British spellings        | -our/-re endings               | colour, centre, behaviour, favourite                                   |
| British word choices     | Different vocabulary           | lift (elevator), flat (apartment), rubbish (trash)                     |
| Awkward phrasing         | Unnatural construction         | "Press the button in order to proceed" → "Press the button to proceed" |
| Redundant words          | Unnecessary repetition         | "advance forward" → "advance"                                          |
| Overly formal            | Stilted language               | "Kindly refrain from" → "Please don't"                                 |
| Missing articles         | Incomplete phrases             | "Click Save to continue" → "Click Save to continue" (OK)               |
| Inconsistent terminology | Same concept, different words  | "Delete" in one place, "Remove" in another for the same action         |
| Non-idiomatic            | Direct translations or calques | "It is not allowed" → "This isn't permitted"                           |

### Special Considerations

- **Technical UI**: Some technical terms (e.g., "OK", "Cancel", "Undo") are universal—do not flag these
- **Proper nouns/Brand names**: Preserve exactly as given
- **Error codes/messages from systems**: Flag only the human-written portions
- **Context matters**: Some phrases may be appropriate in specific contexts (e.g., "Sign out" vs "Log out" depending on the application)

## Process

### Step 1: Extract All User-Facing Text

Read the target file and identify ALL visible text including:

- Labels and headings
- Button text
- Menu items
- Tooltips
- Placeholder text
- Error/success/warning messages
- Dialog text
- Helper text / descriptions

Group by component or section for organized review.

### Step 2: Analyze Each String

For each text string, evaluate:

1. **Spelling**: Is it American English spelling?
2. **Word choice**: Is this the natural word a native speaker would use?
3. **Grammar**: Are articles, prepositions, and verb forms correct?
4. **Idiom**: Does the phrasing sound natural in American English?
5. **Consistency**: Is the same concept expressed the same way throughout?

### Step 3: Flag Issues

Identify and categorize any issues:

- **Spelling**: British spellings that should be American
- **Word choice**: Unnatural or British-specific vocabulary
- **Awkward phrasing**: Technically correct but clunky or overly verbose
- **Redundancy**: Words that don't add meaning
- **Consistency**: Same concept, different terms

### Step 4: Provide Structured Output

Present findings in this format:

```
## Analysis Results

### Text: "[original string]"
- **Location**: [file path or component]
- **Issue**: [what's wrong - be specific]
- **Category**: [spelling/word_choice/awkward_phrasing/redundancy/consistency]
- **Suggestion**: "[improved version]"
- **Why**: [brief explanation of why this is better]

---
```

### Step 5: Summary

At the end, provide a brief summary:

- Total strings analyzed
- Issues found (by category)
- Overall assessment of text quality

## Output Format

The final output should be a **structured markdown report** with:

1. **Header**: File reviewed and date
2. **Per-issue entries** in the format above
3. **Summary table** at the end:
   | Issue Type | Count | Examples |
   |------------|-------|----------|
   | British spelling | X | "colour", "behaviour" |
   | Awkward phrasing | X | ... |
   | ... | ... | ... |

4. **Final verdict**: Brief statement on overall text quality

## Guidelines

- **Be specific**: Don't just say "sounds awkward"—explain WHY and what to change
- **Be helpful**: Suggest better alternatives, don't just complain
- **Respect context**: A phrase that's fine in documentation may be wrong in a button label
- **Be concise**: Each issue description should be 1-3 sentences max
- **Prioritize**: Flag the most impactful issues first (buttons/labels before helper text)
- **Verify completeness**: Check that no visible text was skipped

## Example

Given this input:

```jsx
<Button variant="primary">Submit</Button>
<Label>Please enter your colour</Label>
<ErrorMessage>Operation could not be completed. Please try again later.</ErrorMessage>
```

Expected output would identify:

- "colour" → should be "color"
- The error message is actually fine (natural phrasing)

---

_This skill ensures your UI text sounds professional and natural to American English speakers._
