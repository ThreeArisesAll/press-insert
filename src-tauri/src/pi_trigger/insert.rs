//! Trigger execution: looks up content by rapid-ID from the database, resolves
//! template variables (`{{variable_name}}`), builds the final insert payload,
//! and hands it to the shortcut subsystem for clipboard copy + paste.
//!
//! Key functions:
//! * [`execute_trigger_job`] — main entry point: look up content, resolve
//!   templates, build parts, execute insert.
//! * [`join_combo_text_parts`] — merges text fragments with an optional
//!   auto-append space between them.
//! * [`derive_direct_insert_target`] — builds a focus target identity from the
//!   snapshot captured at trigger time.

use std::collections::{HashMap, HashSet};
use std::thread;
use std::time::Duration;

use tauri::{AppHandle, Manager};

use crate::insert_session::{
    InsertSessionGuard, InsertSessionOwner, InsertTargetIdentity, InsertTargetStrength,
    ShortcutGlobalState,
};

use super::emit_insert_success_event;
use super::template::{request_direct_insert_template_values, DirectInsertTemplateState};
use super::types::{
    parse_bool_setting, DirectInsertPart, AUTO_APPEND_COMBO_SPACE_DEFAULT,
    AUTO_APPEND_COMBO_SPACE_SETTING_KEY, DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE,
};

struct DirectInsertLookupContext {
    contents: Vec<crate::database::Content>,
    auto_append_space: bool,
}

pub(crate) fn load_auto_append_combo_space_from_db(app_handle: &AppHandle) -> bool {
    let raw_value = crate::database::with_database(app_handle, |db| {
        db.get_setting(AUTO_APPEND_COMBO_SPACE_SETTING_KEY)
            .map_err(|error| error.to_string())
    })
    .ok()
    .flatten();
    parse_bool_setting(raw_value, AUTO_APPEND_COMBO_SPACE_DEFAULT)
}

pub(crate) fn join_combo_text_parts(parts: &[String], auto_append_space: bool) -> String {
    let mut combined = String::new();

    for part in parts {
        if part.is_empty() {
            continue;
        }

        if combined.is_empty() {
            combined.push_str(part);
            continue;
        }

        if !auto_append_space {
            combined.push_str(part);
            continue;
        }

        if part
            .chars()
            .next()
            .map(|ch| ch.is_whitespace())
            .unwrap_or(false)
        {
            combined.push_str(part);
            continue;
        }

        if combined
            .chars()
            .last()
            .map(|ch| ch.is_whitespace())
            .unwrap_or(false)
        {
            combined.push_str(part);
        } else {
            combined.push(' ');
            combined.push_str(part);
        }
    }

    combined
}

fn flush_pending_text_parts(
    pending_text_parts: &mut Vec<String>,
    auto_append_space: bool,
    sequence_parts: &mut Vec<DirectInsertPart>,
    template_values: &HashMap<String, String>,
) -> Result<(), String> {
    if pending_text_parts.is_empty() {
        return Ok(());
    }

    let combined_text = join_combo_text_parts(pending_text_parts, auto_append_space);
    pending_text_parts.clear();

    if combined_text.is_empty() {
        return Ok(());
    }

    let rendered = crate::template::render_text(&combined_text, template_values)
        .map_err(|error| format!("Template rendering failed: {}", error))?;

    if !rendered.is_empty() {
        sequence_parts.push(DirectInsertPart::Text(rendered));
    }

    Ok(())
}

fn build_direct_media_insert_part(content: &crate::database::Content) -> Option<DirectInsertPart> {
    match content.content_type {
        crate::database::ContentType::Image => Some(DirectInsertPart::ImagePath(
            crate::insert_session::trim_non_empty(content.image_path.as_deref())?,
        )),
        crate::database::ContentType::Video => Some(DirectInsertPart::VideoPath(
            crate::insert_session::trim_non_empty(content.video_path.as_deref())?,
        )),
        crate::database::ContentType::Audio => Some(DirectInsertPart::AudioPath(
            crate::insert_session::trim_non_empty(content.audio_path.as_deref())?,
        )),
        _ => None,
    }
}

fn build_direct_insert_parts_from_contents(
    rapid_ids: &[i64],
    contents: &[crate::database::Content],
    auto_append_space: bool,
    template_values: &HashMap<String, String>,
) -> Result<Vec<DirectInsertPart>, String> {
    let mut sequence_parts: Vec<DirectInsertPart> = Vec::new();
    let mut pending_text_parts: Vec<String> = Vec::new();

    for rapid_id in rapid_ids {
        let content = contents
            .iter()
            .find(|content| content.rapid_id == *rapid_id)
            .ok_or_else(|| format!("Content ID {} was not found.", rapid_id))?;

        match content.content_type {
            crate::database::ContentType::Text => {
                if let Some(text) = content.text_value.as_deref() {
                    if !text.is_empty() {
                        pending_text_parts.push(text.to_string());
                    }
                }
            }
            crate::database::ContentType::Url => {
                if let Some(url) = content.url_value.as_deref() {
                    if !url.is_empty() {
                        pending_text_parts.push(url.to_string());
                    }
                }
            }
            crate::database::ContentType::Image
            | crate::database::ContentType::Video
            | crate::database::ContentType::Audio => {
                flush_pending_text_parts(
                    &mut pending_text_parts,
                    auto_append_space,
                    &mut sequence_parts,
                    template_values,
                )?;
                if let Some(media_part) = build_direct_media_insert_part(content) {
                    sequence_parts.push(media_part);
                }
            }
        }
    }

    flush_pending_text_parts(
        &mut pending_text_parts,
        auto_append_space,
        &mut sequence_parts,
        template_values,
    )?;

    Ok(sequence_parts)
}

pub(crate) fn collect_direct_insert_template_variables(
    rapid_ids: &[i64],
    contents: &[crate::database::Content],
) -> Result<Vec<String>, String> {
    let mut variables = Vec::new();
    let mut seen = HashSet::new();

    for rapid_id in rapid_ids {
        let content = contents
            .iter()
            .find(|content| content.rapid_id == *rapid_id)
            .ok_or_else(|| format!("Content ID {} was not found.", rapid_id))?;
        let Some(text) = content.text_value.as_deref() else {
            continue;
        };
        for variable in crate::template::extract_variables(text) {
            if seen.insert(variable.clone()) {
                variables.push(variable);
            }
        }
    }

    Ok(variables)
}

fn lookup_direct_insert_context(
    app_handle: &AppHandle,
    rapid_ids: &[i64],
) -> Result<DirectInsertLookupContext, String> {
    if rapid_ids.is_empty() {
        return Err("No content IDs found in *- or =- trigger.".to_string());
    }

    let auto_append_space = load_auto_append_combo_space_from_db(app_handle);

    let contents = crate::database::with_database(app_handle, |db| {
        db.get_contents_by_rapid_ids(rapid_ids)
            .map_err(|error| format!("Failed to load contents by Rapid ID: {}", error))
    })?;

    for rapid_id in rapid_ids {
        if !contents.iter().any(|content| content.rapid_id == *rapid_id) {
            return Err(format!("Content ID {} was not found.", rapid_id));
        }
    }

    Ok(DirectInsertLookupContext {
        contents,
        auto_append_space,
    })
}

pub(crate) fn should_clear_invalid_direct_insert_input(error: &str) -> bool {
    error.starts_with("Content ID ") && error.ends_with(" was not found.")
}

pub(crate) fn should_suppress_lookup_failed_event(error: &str) -> bool {
    should_clear_invalid_direct_insert_input(error)
        || error == DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE
}

fn resolve_direct_insert_lookup_or_clear_invalid_input<T, B>(
    lookup_result: Result<T, String>,
    token_length: usize,
    simulate_backspace: &B,
) -> Result<T, String>
where
    B: Fn(usize) -> Result<(), String>,
{
    match lookup_result {
        Ok(sequence_parts) => Ok(sequence_parts),
        Err(error) => {
            if should_clear_invalid_direct_insert_input(&error) {
                simulate_backspace(token_length).map_err(|clear_error| {
                    format!("{error} Failed to clear invalid *-/=- input: {clear_error}")
                })?;
            }
            Err(error)
        }
    }
}

pub(crate) fn execute_trigger_job<F, B>(
    app_handle: &AppHandle,
    rapid_ids: &[i64],
    token_length: usize,
    target: Option<InsertTargetIdentity>,
    validate_focus: F,
    simulate_backspace: B,
) -> Result<(), String>
where
    F: FnOnce() -> Result<(), String>,
    B: Fn(usize) -> Result<(), String>,
{
    let shortcut_state = app_handle.state::<ShortcutGlobalState>();
    let template_state = app_handle.state::<DirectInsertTemplateState>();
    let _session_guard = InsertSessionGuard::new(
        shortcut_state.inner(),
        InsertSessionOwner::DirectInsert,
        target,
    )?;
    validate_focus()?;
    let lookup_context = resolve_direct_insert_lookup_or_clear_invalid_input(
        lookup_direct_insert_context(app_handle, rapid_ids),
        token_length,
        &simulate_backspace,
    )?;
    let template_values = request_direct_insert_template_values(
        app_handle,
        template_state.inner(),
        collect_direct_insert_template_variables(rapid_ids, &lookup_context.contents)?,
    )?;
    let sequence_parts = build_direct_insert_parts_from_contents(
        rapid_ids,
        &lookup_context.contents,
        lookup_context.auto_append_space,
        &template_values,
    )?;

    let _clipboard_guard = crate::shortcut::ClipboardMonitoringPauseGuard::pause("[pi_trigger]");

    // On macOS, the template values popup may have shifted focus away from
    // the target application. Before simulating backspace (which needs to
    // delete the *-ID text in the target app), restore focus to the target.
    #[cfg(target_os = "macos")]
    {
        if let Some(prev_window) = shortcut_state
            .previous_window
            .lock()
            .ok()
            .and_then(|guard| guard.clone())
        {
            if let Some(handle) = &prev_window.window_handle {
                let current_fg = crate::shortcut::get_foreground_window_info_internal();
                let is_focused = crate::insert_session::foreground_matches_previous_window(
                    &prev_window,
                    &current_fg,
                );
                if !is_focused {
                    eprintln!(
                        "[pi_trigger] macOS: focus not on target before backspace, restoring to {}",
                        handle
                    );
                    let _ = crate::shortcut::restore_focus_to_previous_window(
                        handle,
                        prev_window.focus_handle.as_deref(),
                    );
                    thread::sleep(Duration::from_millis(50));
                }
            }
        }
    }

    simulate_backspace(token_length)?;
    thread::sleep(Duration::from_millis(20));
    let paste_error = tauri::async_runtime::block_on(crate::shortcut::execute_insert_sequence(
        &sequence_parts,
        app_handle,
        shortcut_state.inner(),
        "[pi_trigger]",
        "insert part",
        false,
        lookup_context.auto_append_space,
    ));
    if let Some(error) = paste_error {
        return Err(error);
    }

    emit_insert_success_event(app_handle);
    Ok(())
}

#[cfg_attr(not(test), allow(dead_code))]
pub(crate) fn derive_direct_insert_target(
    focus_token: Option<&str>,
    strength: InsertTargetStrength,
) -> Option<InsertTargetIdentity> {
    let focus_token = focus_token
        .map(str::trim)
        .filter(|value| !value.is_empty())?;
    Some(InsertTargetIdentity {
        key: format!("focus:{focus_token}"),
        strength,
    })
}

#[cfg(test)]
mod tests {
    use super::super::types::DirectInsertPart;
    use super::{
        build_direct_insert_parts_from_contents, collect_direct_insert_template_variables,
        derive_direct_insert_target, join_combo_text_parts,
        resolve_direct_insert_lookup_or_clear_invalid_input,
        should_clear_invalid_direct_insert_input, should_suppress_lookup_failed_event,
        DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE,
    };
    use crate::insert_session::{InsertTargetIdentity, InsertTargetStrength};
    use std::cell::RefCell;
    use std::collections::HashMap;

    fn empty_template_values() -> HashMap<String, String> {
        HashMap::new()
    }

    fn make_content(
        rapid_id: i64,
        content_type: crate::database::ContentType,
        text_value: Option<&str>,
        image_path: Option<&str>,
        video_path: Option<&str>,
        audio_path: Option<&str>,
    ) -> crate::database::Content {
        crate::database::Content {
            id: rapid_id,
            rapid_id,
            library_id: 1,
            content_type,
            text_value: text_value.map(|v| v.to_string()),
            image_path: image_path.map(|v| v.to_string()),
            video_path: video_path.map(|v| v.to_string()),
            audio_path: audio_path.map(|v| v.to_string()),
            note_text: None,
            tags: vec![],
            is_starred: false,
            position: rapid_id,
            created_at: 0,
            updated_at: 0,
            url_value: None,
            thumbnail_path: None,
        }
    }

    #[test]
    fn missing_rapid_id_errors_clear_invalid_direct_insert_input() {
        let cleared = RefCell::new(Vec::new());
        let result = resolve_direct_insert_lookup_or_clear_invalid_input::<(), _>(
            Err("Content ID 888 was not found.".to_string()),
            8,
            &|count| {
                cleared.borrow_mut().push(count);
                Ok(())
            },
        );

        assert_eq!(result, Err("Content ID 888 was not found.".to_string()));
        assert_eq!(*cleared.borrow(), vec![8]);
    }

    #[test]
    fn non_lookup_errors_do_not_clear_direct_insert_input() {
        let cleared = RefCell::new(Vec::new());
        let result = resolve_direct_insert_lookup_or_clear_invalid_input::<(), _>(
            Err("Failed to load contents by Rapid ID: db unavailable".to_string()),
            8,
            &|count| {
                cleared.borrow_mut().push(count);
                Ok(())
            },
        );

        assert_eq!(
            result,
            Err("Failed to load contents by Rapid ID: db unavailable".to_string())
        );
        assert!(cleared.borrow().is_empty());
    }

    #[test]
    fn clear_invalid_direct_insert_input_failures_keep_original_lookup_context() {
        let result = resolve_direct_insert_lookup_or_clear_invalid_input::<(), _>(
            Err("Content ID 888 was not found.".to_string()),
            8,
            &|_| Err("backspace failed".to_string()),
        );

        assert_eq!(
            result,
            Err(
                "Content ID 888 was not found. Failed to clear invalid *-/=- input: backspace failed"
                    .to_string()
            )
        );
    }

    #[test]
    fn invalid_direct_insert_input_detection_matches_missing_rapid_id_errors() {
        assert!(should_clear_invalid_direct_insert_input(
            "Content ID 888 was not found."
        ));
        assert!(!should_clear_invalid_direct_insert_input(
            "Failed to load contents by Rapid ID: db unavailable"
        ));
    }

    #[test]
    fn invalid_direct_insert_lookup_failures_do_not_emit_user_facing_errors() {
        assert!(should_suppress_lookup_failed_event(
            "Content ID 888 was not found."
        ));
        assert!(should_suppress_lookup_failed_event(
            DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE
        ));
        assert!(!should_suppress_lookup_failed_event(
            "Failed to load contents by Rapid ID: db unavailable"
        ));
    }

    #[test]
    fn join_combo_text_parts_matches_frontend_spacing_rules() {
        let with_space = join_combo_text_parts(&["Alpha".into(), "Beta".into()], true);
        let without_space = join_combo_text_parts(&["Alpha".into(), "Beta".into()], false);
        let prefixed_space = join_combo_text_parts(&["Alpha".into(), " Beta".into()], true);

        assert_eq!(with_space, "Alpha Beta");
        assert_eq!(without_space, "AlphaBeta");
        assert_eq!(prefixed_space, "Alpha Beta");
    }

    #[test]
    fn build_direct_insert_parts_supports_mixed_sequence_order() {
        let contents = vec![
            make_content(
                1,
                crate::database::ContentType::Text,
                Some("Alpha"),
                None,
                None,
                None,
            ),
            make_content(
                2,
                crate::database::ContentType::Text,
                Some("Beta"),
                None,
                None,
                None,
            ),
            make_content(
                3,
                crate::database::ContentType::Image,
                None,
                Some("C:/tmp/alpha.png"),
                None,
                None,
            ),
            make_content(
                4,
                crate::database::ContentType::Video,
                None,
                None,
                Some("C:/tmp/clip.mp4"),
                None,
            ),
            make_content(
                5,
                crate::database::ContentType::Audio,
                None,
                None,
                None,
                Some("C:/tmp/voice.mp3"),
            ),
            make_content(
                6,
                crate::database::ContentType::Text,
                Some("Gamma"),
                None,
                None,
                None,
            ),
        ];

        let template_values = empty_template_values();
        let parts = build_direct_insert_parts_from_contents(
            &[1, 2, 3, 4, 5, 6],
            &contents,
            true,
            &template_values,
        )
        .expect("mixed sequence should assemble");

        assert_eq!(
            parts,
            vec![
                DirectInsertPart::Text("Alpha Beta".to_string()),
                DirectInsertPart::ImagePath("C:/tmp/alpha.png".to_string()),
                DirectInsertPart::VideoPath("C:/tmp/clip.mp4".to_string()),
                DirectInsertPart::AudioPath("C:/tmp/voice.mp3".to_string()),
                DirectInsertPart::Text("Gamma".to_string()),
            ]
        );
    }

    #[test]
    fn build_direct_insert_parts_skips_unavailable_media_and_keeps_valid_order() {
        let contents = vec![
            make_content(
                20,
                crate::database::ContentType::Text,
                Some("Alpha"),
                None,
                None,
                None,
            ),
            make_content(
                84,
                crate::database::ContentType::Video,
                None,
                None,
                Some("   "),
                None,
            ),
            make_content(
                60,
                crate::database::ContentType::Image,
                None,
                Some("C:/tmp/valid.png"),
                None,
                None,
            ),
            make_content(
                80,
                crate::database::ContentType::Audio,
                None,
                None,
                None,
                Some(""),
            ),
        ];

        let template_values = empty_template_values();
        let parts = build_direct_insert_parts_from_contents(
            &[20, 84, 60, 80],
            &contents,
            true,
            &template_values,
        )
        .expect("missing media payloads should be skipped");

        assert_eq!(
            parts,
            vec![
                DirectInsertPart::Text("Alpha".to_string()),
                DirectInsertPart::ImagePath("C:/tmp/valid.png".to_string()),
            ]
        );
    }

    #[test]
    fn build_direct_insert_parts_all_unavailable_media_returns_empty_sequence() {
        let contents = vec![
            make_content(
                84,
                crate::database::ContentType::Video,
                None,
                None,
                Some("   "),
                None,
            ),
            make_content(
                80,
                crate::database::ContentType::Audio,
                None,
                None,
                None,
                Some(""),
            ),
        ];

        let template_values = empty_template_values();
        let parts =
            build_direct_insert_parts_from_contents(&[84, 80], &contents, true, &template_values)
                .expect(
                    "all unavailable media payloads should assemble as an empty no-op sequence",
                );

        assert!(parts.is_empty());
    }

    #[test]
    fn build_direct_insert_parts_respects_auto_space_toggle() {
        let contents = vec![
            make_content(
                11,
                crate::database::ContentType::Text,
                Some("A"),
                None,
                None,
                None,
            ),
            make_content(
                12,
                crate::database::ContentType::Text,
                Some("B"),
                None,
                None,
                None,
            ),
        ];

        let template_values = empty_template_values();
        let parts =
            build_direct_insert_parts_from_contents(&[11, 12], &contents, false, &template_values)
                .expect("text-only sequence should assemble");

        assert_eq!(parts, vec![DirectInsertPart::Text("AB".to_string())]);
    }

    #[test]
    fn build_direct_insert_parts_renders_template_variables() {
        let contents = vec![
            make_content(
                11,
                crate::database::ContentType::Text,
                Some("Hello {{name}}"),
                None,
                None,
                None,
            ),
            make_content(
                12,
                crate::database::ContentType::Text,
                Some("from {{team}}"),
                None,
                None,
                None,
            ),
        ];
        let template_values = HashMap::from([
            ("name".to_string(), "Alice".to_string()),
            ("team".to_string(), "Support".to_string()),
        ]);

        let parts =
            build_direct_insert_parts_from_contents(&[11, 12], &contents, true, &template_values)
                .expect("template text should render");

        assert_eq!(
            parts,
            vec![DirectInsertPart::Text(
                "Hello Alice from Support".to_string()
            )]
        );
    }

    #[test]
    fn collect_direct_insert_template_variables_preserves_rapid_id_order() {
        let contents = vec![
            make_content(
                11,
                crate::database::ContentType::Text,
                Some("{{name}} {{team}}"),
                None,
                None,
                None,
            ),
            make_content(
                12,
                crate::database::ContentType::Text,
                Some("{{team}} {{ticket}}"),
                None,
                None,
                None,
            ),
        ];

        let variables = collect_direct_insert_template_variables(&[12, 11], &contents)
            .expect("variables should extract");

        assert_eq!(variables, vec!["team", "ticket", "name"]);
    }

    #[test]
    fn build_direct_insert_parts_can_resolve_ids_from_different_libraries() {
        let mut first = make_content(
            21,
            crate::database::ContentType::Text,
            Some("Alpha"),
            None,
            None,
            None,
        );
        first.library_id = 1;
        let mut second = make_content(
            22,
            crate::database::ContentType::Text,
            Some("Beta"),
            None,
            None,
            None,
        );
        second.library_id = 2;

        let template_values = empty_template_values();
        let parts = build_direct_insert_parts_from_contents(
            &[21, 22],
            &[first, second],
            true,
            &template_values,
        )
        .expect("cross-library global IDs should assemble");

        assert_eq!(
            parts,
            vec![DirectInsertPart::Text("Alpha Beta".to_string())]
        );
    }

    #[test]
    fn derive_direct_insert_target_rejects_blank_tokens() {
        assert_eq!(
            derive_direct_insert_target(Some("   "), InsertTargetStrength::Weak,),
            None
        );
        assert_eq!(
            derive_direct_insert_target(None, InsertTargetStrength::Strong),
            None
        );
    }

    #[test]
    fn derive_direct_insert_target_preserves_strength() {
        let strong = derive_direct_insert_target(Some("0x123"), InsertTargetStrength::Strong)
            .expect("strong target should exist");
        assert_eq!(
            strong,
            InsertTargetIdentity {
                key: "focus:0x123".to_string(),
                strength: InsertTargetStrength::Strong,
            }
        );

        let weak = derive_direct_insert_target(Some("12345"), InsertTargetStrength::Weak)
            .expect("weak target should exist");
        assert_eq!(
            weak,
            InsertTargetIdentity {
                key: "focus:12345".to_string(),
                strength: InsertTargetStrength::Weak,
            }
        );
    }
}
