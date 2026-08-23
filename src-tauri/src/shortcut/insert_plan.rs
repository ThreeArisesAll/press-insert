//! Pure Insert Plan construction shared by native insert callers.

use crate::shortcut::types::InsertPart;

#[derive(Debug, PartialEq)]
pub(crate) struct InsertPlanEntry {
    /// Planned text or file payload.
    pub part: InsertPart,
    /// 1-based index of the first normalized source part represented here.
    pub source_index: usize,
}

/// Build a deterministic plan without consulting runtime file availability.
///
/// Zero-length text parts are removed, whitespace-only text is preserved, and
/// an empty input produces an empty plan.
pub(crate) fn create_insert_plan(
    parts: &[InsertPart],
    separator: &str,
    sentence_end: &str,
) -> Vec<InsertPlanEntry> {
    let mut plan = Vec::new();
    let mut pending_text = Vec::new();
    let mut pending_text_start_index = 0usize;
    let mut text_remaining = parts
        .iter()
        .filter(|part| matches!(part, InsertPart::Text(text) if !text.is_empty()))
        .count();

    let flush_text = |plan: &mut Vec<InsertPlanEntry>,
                      pending_text: &mut Vec<String>,
                      pending_text_start_index: &mut usize,
                      append_sentence_end: bool| {
        if pending_text.is_empty() {
            return;
        }

        let mut text = pending_text.join(separator);
        if append_sentence_end {
            text.push_str(sentence_end);
        }
        plan.push(InsertPlanEntry {
            part: InsertPart::Text(text),
            source_index: *pending_text_start_index,
        });
        pending_text.clear();
        *pending_text_start_index = 0;
    };

    for (index, part) in parts.iter().enumerate() {
        let source_index = index + 1;

        match part {
            InsertPart::Text(text) if text.is_empty() => {}
            InsertPart::Text(text) => {
                if pending_text.is_empty() {
                    pending_text_start_index = source_index;
                }
                pending_text.push(text.clone());
                text_remaining = text_remaining.saturating_sub(1);
            }
            InsertPart::FilePath(_) => {
                flush_text(
                    &mut plan,
                    &mut pending_text,
                    &mut pending_text_start_index,
                    text_remaining == 0,
                );
                plan.push(InsertPlanEntry {
                    part: part.clone(),
                    source_index,
                });
            }
        }
    }

    flush_text(
        &mut plan,
        &mut pending_text,
        &mut pending_text_start_index,
        true,
    );
    plan
}

#[cfg(test)]
mod tests {
    use super::create_insert_plan;
    use crate::shortcut::types::InsertPart;
    use serde::Deserialize;

    #[derive(Deserialize)]
    #[serde(tag = "kind", rename_all = "camelCase")]
    enum ContractPart {
        Text {
            text: String,
        },
        File {
            #[serde(rename = "filePath")]
            file_path: String,
        },
    }

    impl From<ContractPart> for InsertPart {
        fn from(part: ContractPart) -> Self {
            match part {
                ContractPart::Text { text } => Self::Text(text),
                ContractPart::File { file_path } => Self::FilePath(file_path),
            }
        }
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct ExpectedEntry {
        part: ContractPart,
        source_index: usize,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct ContractCase {
        name: String,
        parts: Vec<ContractPart>,
        separator: String,
        sentence_end: String,
        expected: Vec<ExpectedEntry>,
    }

    #[test]
    fn matches_shared_insert_plan_contract() {
        let contract_cases: Vec<ContractCase> =
            serde_json::from_str(include_str!("../../../tests/contracts/insert-plan.json"))
                .expect("insert plan contract fixture parses");

        for contract_case in contract_cases {
            let parts: Vec<InsertPart> = contract_case.parts.into_iter().map(Into::into).collect();
            let expected: Vec<(InsertPart, usize)> = contract_case
                .expected
                .into_iter()
                .map(|entry| (entry.part.into(), entry.source_index))
                .collect();
            let actual: Vec<(InsertPart, usize)> = create_insert_plan(
                &parts,
                &contract_case.separator,
                &contract_case.sentence_end,
            )
            .into_iter()
            .map(|entry| (entry.part, entry.source_index))
            .collect();

            assert_eq!(actual, expected, "contract case: {}", contract_case.name);
        }
    }
}
