use std::collections::{HashMap, HashSet};
use std::sync::{
    atomic::{AtomicU64, Ordering},
    mpsc, Mutex,
};
use std::thread;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

use crate::insert_session::{
    InsertSessionGuard, InsertSessionOwner, InsertTargetIdentity, InsertTargetStrength,
    ShortcutGlobalState,
};

const DIRECT_INSERT_ENABLED_SETTING_KEY: &str = "pi_direct_insert_enabled";
const DIRECT_INSERT_ENABLED_DEFAULT: bool = true;
const AUTO_APPEND_COMBO_SPACE_SETTING_KEY: &str = "pi_auto_append_combo_space";
const AUTO_APPEND_COMBO_SPACE_DEFAULT: bool = true;
const TRIGGER_PREFIX: &str = "*-";
const DIRECT_INSERT_TEMPLATE_VALUES_REQUEST_EVENT: &str = "pi://template_values_requested";
const DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE: &str =
    "Direct Insert template input was cancelled.";
const DIRECT_INSERT_TEMPLATE_VALUES_TIMEOUT: Duration = Duration::from_secs(300);
const FOCUS_CHANGED_ERROR_MESSAGE: &str =
    "Focus changed before insertion finished. Re-enter the *- trigger.";
const PI_TRIGGER_MAX_BUFFER_LEN: usize = 128;

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct DirectInsertListenerStatus {
    pub ready: bool,
    pub mode: String,
    pub detail: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DirectInsertTemplateValuesRequest {
    pub request_id: String,
    pub variables: Vec<String>,
}

#[derive(Debug, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolveDirectInsertTemplateValuesInput {
    pub request_id: String,
    pub values: Option<HashMap<String, String>>,
    pub error: Option<String>,
}

#[derive(Debug)]
enum DirectInsertTemplateResolution {
    Submitted(HashMap<String, String>),
    Cancelled,
    Failed(String),
}

type PendingDirectInsertTemplateRequestSender = mpsc::SyncSender<DirectInsertTemplateResolution>;

pub struct DirectInsertTemplateState {
    next_request_id: AtomicU64,
    pending_requests: Mutex<HashMap<String, PendingDirectInsertTemplateRequestSender>>,
}

impl DirectInsertTemplateState {
    pub fn new() -> Self {
        Self {
            next_request_id: AtomicU64::new(1),
            pending_requests: Mutex::new(HashMap::new()),
        }
    }

    fn allocate_request_id(&self) -> String {
        format!(
            "direct-insert-template-{}",
            self.next_request_id.fetch_add(1, Ordering::Relaxed)
        )
    }
}

struct DirectInsertLookupContext {
    contents: Vec<crate::database::Content>,
    auto_append_space: bool,
}

pub fn init_direct_insert_template_state() -> DirectInsertTemplateState {
    DirectInsertTemplateState::new()
}

fn parse_bool_setting(raw_value: Option<String>, default_value: bool) -> bool {
    match raw_value.as_deref().map(str::trim) {
        Some(value)
            if value.eq_ignore_ascii_case("true")
                || value == "1"
                || value.eq_ignore_ascii_case("on")
                || value.eq_ignore_ascii_case("yes") =>
        {
            true
        }
        Some(value)
            if value.eq_ignore_ascii_case("false")
                || value == "0"
                || value.eq_ignore_ascii_case("off")
                || value.eq_ignore_ascii_case("no") =>
        {
            false
        }
        Some(_) => default_value,
        None => default_value,
    }
}

fn load_direct_insert_enabled_setting_from_db(app_handle: &AppHandle) -> bool {
    let raw_value = crate::database::with_database(app_handle, |db| {
        db.get_setting(DIRECT_INSERT_ENABLED_SETTING_KEY)
            .map_err(|error| error.to_string())
    })
    .ok()
    .flatten();
    parse_bool_setting(raw_value, DIRECT_INSERT_ENABLED_DEFAULT)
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

fn emit_lookup_failed_event(app_handle: &AppHandle, message: String) {
    eprintln!("[pi_trigger] lookup_failed: {}", message);
    if should_suppress_lookup_failed_event(&message) {
        return;
    }
    if let Err(error) = app_handle.emit("pi://lookup_failed", message.clone()) {
        eprintln!(
            "[pi_trigger] Failed to emit pi://lookup_failed event ({}): {}",
            message, error
        );
    }
}

fn set_runtime_direct_insert_enabled<T>(
    runtime: Option<&T>,
    direct_insert_flag: impl Fn(&T) -> &std::sync::atomic::AtomicBool,
    enabled: bool,
) {
    if let Some(runtime) = runtime {
        direct_insert_flag(runtime).store(enabled, std::sync::atomic::Ordering::Relaxed);
    }
}

fn create_initial_direct_insert_enabled(app_handle: &AppHandle) -> std::sync::atomic::AtomicBool {
    std::sync::atomic::AtomicBool::new(load_direct_insert_enabled_setting_from_db(app_handle))
}

fn run_trigger_worker_loop<T, F>(
    app_handle: AppHandle,
    receiver: std::sync::mpsc::Receiver<T>,
    process_job: F,
) where
    F: Fn(&AppHandle, T) -> Result<(), String>,
{
    while let Ok(job) = receiver.recv() {
        if let Err(error) = process_job(&app_handle, job) {
            emit_lookup_failed_event(&app_handle, error);
        }
    }
}

fn extract_trigger_from_buffer(buffer: &str) -> Option<(Vec<i64>, usize)> {
    let token_index = buffer.rfind(TRIGGER_PREFIX)?;
    let token = &buffer[token_index..];
    if token.len() <= TRIGGER_PREFIX.len() {
        return None;
    }

    let expression = &token[TRIGGER_PREFIX.len()..];
    let ids = parse_trigger_expression(expression)?;
    Some((ids, token.chars().count()))
}

fn parse_trigger_expression(expression: &str) -> Option<Vec<i64>> {
    let normalized_expression = normalize_trigger_expression(expression);
    let mut ids = Vec::new();
    for segment in normalized_expression.split('+') {
        let trimmed_segment = segment.trim();
        if trimmed_segment.is_empty() || !trimmed_segment.chars().all(|ch| ch.is_ascii_digit()) {
            return None;
        }

        let parsed = trimmed_segment.parse::<i64>().ok()?;
        if parsed <= 0 {
            return None;
        }
        ids.push(parsed);
    }

    if ids.is_empty() {
        return None;
    }
    Some(ids)
}

fn normalize_trigger_expression(expression: &str) -> String {
    expression
        .chars()
        .map(|ch| match ch {
            '=' | '＋' => '+',
            _ => ch,
        })
        .collect()
}

fn append_buffer_char_with_limit(buffer: &mut String, ch: char) {
    buffer.push(ch);
    if buffer.len() > PI_TRIGGER_MAX_BUFFER_LEN {
        let overflow = buffer.len() - PI_TRIGGER_MAX_BUFFER_LEN;
        buffer.drain(..overflow);
    }
}

#[cfg(test)]
fn extract_trigger_from_runtime_chars(chars: &str) -> Option<(Vec<i64>, usize)> {
    let mut buffer = String::new();

    for ch in chars.chars() {
        append_buffer_char_with_limit(&mut buffer, ch);
    }

    extract_trigger_from_buffer(&buffer)
}

fn clear_runtime_input_buffer<T>(
    runtime: &T,
    input_buffer: impl Fn(&T) -> &std::sync::Mutex<String>,
) {
    if let Ok(mut buffer) = input_buffer(runtime).lock() {
        buffer.clear();
    }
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

type DirectInsertPart = crate::shortcut::InsertPart;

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
        crate::database::ContentType::Image => content
            .image_path
            .as_deref()
            .map(str::trim)
            .filter(|path| !path.is_empty())
            .map(|path| DirectInsertPart::ImagePath(path.to_string())),
        crate::database::ContentType::Video => content
            .video_path
            .as_deref()
            .map(str::trim)
            .filter(|path| !path.is_empty())
            .map(|path| DirectInsertPart::VideoPath(path.to_string())),
        crate::database::ContentType::Audio => content
            .audio_path
            .as_deref()
            .map(str::trim)
            .filter(|path| !path.is_empty())
            .map(|path| DirectInsertPart::AudioPath(path.to_string())),
        _ => None,
    }
}

fn build_direct_insert_parts_from_contents(
    display_ids: &[i64],
    contents: &[crate::database::Content],
    auto_append_space: bool,
    template_values: &HashMap<String, String>,
) -> Result<Vec<DirectInsertPart>, String> {
    let content_by_display_id: HashMap<i64, &crate::database::Content> = contents
        .iter()
        .map(|content| (content.display_id, content))
        .collect();
    let mut sequence_parts: Vec<DirectInsertPart> = Vec::new();
    let mut pending_text_parts: Vec<String> = Vec::new();

    for display_id in display_ids {
        let content = content_by_display_id
            .get(display_id)
            .copied()
            .ok_or_else(|| format!("Content ID {} was not found.", display_id))?;

        match content.content_type {
            crate::database::ContentType::Text => {
                if let Some(text) = content.text_value.as_deref() {
                    if !text.is_empty() {
                        pending_text_parts.push(text.to_string());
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

fn collect_direct_insert_template_variables(
    display_ids: &[i64],
    contents: &[crate::database::Content],
) -> Result<Vec<String>, String> {
    let content_by_display_id: HashMap<i64, &crate::database::Content> = contents
        .iter()
        .map(|content| (content.display_id, content))
        .collect();
    let mut variables = Vec::new();
    let mut seen = HashSet::new();

    for display_id in display_ids {
        let content = content_by_display_id
            .get(display_id)
            .copied()
            .ok_or_else(|| format!("Content ID {} was not found.", display_id))?;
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
    display_ids: &[i64],
) -> Result<DirectInsertLookupContext, String> {
    if display_ids.is_empty() {
        return Err("No content IDs found in *- trigger.".to_string());
    }

    let auto_append_space = load_auto_append_combo_space_from_db(app_handle);

    let contents = crate::database::with_database(app_handle, |db| {
        db.get_contents_by_display_ids(display_ids)
            .map_err(|error| format!("Failed to load contents by display ID: {}", error))
    })?;

    for display_id in display_ids {
        if !contents
            .iter()
            .any(|content| content.display_id == *display_id)
        {
            return Err(format!("Content ID {} was not found.", display_id));
        }
    }

    Ok(DirectInsertLookupContext {
        contents,
        auto_append_space,
    })
}

fn should_clear_invalid_direct_insert_input(error: &str) -> bool {
    error.starts_with("Content ID ") && error.ends_with(" was not found.")
}

fn should_suppress_lookup_failed_event(error: &str) -> bool {
    should_clear_invalid_direct_insert_input(error)
        || error == DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE
}

fn insert_pending_direct_insert_template_request(
    state: &DirectInsertTemplateState,
    request_id: &str,
    sender: PendingDirectInsertTemplateRequestSender,
) -> Result<(), String> {
    state
        .pending_requests
        .lock()
        .map_err(|error| format!("Failed to lock Direct Insert template requests: {}", error))?
        .insert(request_id.to_string(), sender);
    Ok(())
}

fn remove_pending_direct_insert_template_request(
    state: &DirectInsertTemplateState,
    request_id: &str,
) -> Result<Option<PendingDirectInsertTemplateRequestSender>, String> {
    Ok(state
        .pending_requests
        .lock()
        .map_err(|error| format!("Failed to lock Direct Insert template requests: {}", error))?
        .remove(request_id))
}

fn request_direct_insert_template_values(
    app_handle: &AppHandle,
    template_state: &DirectInsertTemplateState,
    variables: Vec<String>,
) -> Result<HashMap<String, String>, String> {
    if variables.is_empty() {
        return Ok(HashMap::new());
    }

    let request_id = template_state.allocate_request_id();
    let (sender, receiver) = mpsc::sync_channel::<DirectInsertTemplateResolution>(1);
    insert_pending_direct_insert_template_request(template_state, &request_id, sender)?;

    let emit_result = app_handle.emit(
        DIRECT_INSERT_TEMPLATE_VALUES_REQUEST_EVENT,
        DirectInsertTemplateValuesRequest {
            request_id: request_id.clone(),
            variables,
        },
    );
    if let Err(error) = emit_result {
        let _ = remove_pending_direct_insert_template_request(template_state, &request_id);
        return Err(format!(
            "Failed to request Direct Insert template values: {}",
            error
        ));
    }

    match receiver.recv_timeout(DIRECT_INSERT_TEMPLATE_VALUES_TIMEOUT) {
        Ok(DirectInsertTemplateResolution::Submitted(values)) => Ok(values),
        Ok(DirectInsertTemplateResolution::Cancelled) => {
            Err(DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE.to_string())
        }
        Ok(DirectInsertTemplateResolution::Failed(error)) => Err(format!(
            "Failed to resolve Direct Insert template values: {}",
            error
        )),
        Err(mpsc::RecvTimeoutError::Timeout) => {
            let _ = remove_pending_direct_insert_template_request(template_state, &request_id);
            Err("Timed out waiting for Direct Insert template input.".to_string())
        }
        Err(mpsc::RecvTimeoutError::Disconnected) => {
            let _ = remove_pending_direct_insert_template_request(template_state, &request_id);
            Err("Direct Insert template input channel closed unexpectedly.".to_string())
        }
    }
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
                    format!("{error} Failed to clear invalid *- input: {clear_error}")
                })?;
            }
            Err(error)
        }
    }
}

fn execute_trigger_job<F, B>(
    app_handle: &AppHandle,
    display_ids: &[i64],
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
        lookup_direct_insert_context(app_handle, display_ids),
        token_length,
        &simulate_backspace,
    )?;
    let template_values = request_direct_insert_template_values(
        app_handle,
        template_state.inner(),
        collect_direct_insert_template_variables(display_ids, &lookup_context.contents)?,
    )?;
    let sequence_parts = build_direct_insert_parts_from_contents(
        display_ids,
        &lookup_context.contents,
        lookup_context.auto_append_space,
        &template_values,
    )?;

    let _clipboard_guard = crate::shortcut::ClipboardMonitoringPauseGuard::pause("[pi_trigger]");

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

    Ok(())
}

fn derive_direct_insert_target(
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

#[tauri::command]
pub async fn get_pi_direct_insert_enabled(app_handle: AppHandle) -> Result<bool, String> {
    let raw_value = crate::database::with_database(&app_handle, |db| {
        db.get_setting(DIRECT_INSERT_ENABLED_SETTING_KEY)
            .map_err(|error| error.to_string())
    })?;
    Ok(parse_bool_setting(raw_value, DIRECT_INSERT_ENABLED_DEFAULT))
}

#[tauri::command]
pub async fn set_pi_direct_insert_enabled(
    app_handle: AppHandle,
    enabled: bool,
) -> Result<(), String> {
    crate::database::with_database(&app_handle, |db| {
        db.set_setting(crate::database::SetSettingInput {
            key: DIRECT_INSERT_ENABLED_SETTING_KEY.to_string(),
            value: enabled.to_string(),
        })
        .map_err(|error| error.to_string())
    })?;

    #[cfg(windows)]
    windows_impl::set_direct_insert_enabled(enabled);

    #[cfg(target_os = "macos")]
    unix_impl::set_direct_insert_enabled(enabled);

    Ok(())
}

#[tauri::command]
pub async fn resolve_pi_direct_insert_template_values(
    input: ResolveDirectInsertTemplateValuesInput,
    state: tauri::State<'_, DirectInsertTemplateState>,
) -> Result<(), String> {
    let Some(sender) =
        remove_pending_direct_insert_template_request(state.inner(), &input.request_id)?
    else {
        return Ok(());
    };

    let resolution = if let Some(error) = input.error.map(|value| value.trim().to_string()) {
        if error.is_empty() {
            DirectInsertTemplateResolution::Cancelled
        } else {
            DirectInsertTemplateResolution::Failed(error)
        }
    } else if let Some(values) = input.values {
        DirectInsertTemplateResolution::Submitted(values)
    } else {
        DirectInsertTemplateResolution::Cancelled
    };

    let _ = sender.send(resolution);
    Ok(())
}

pub fn init_pi_trigger_listener(app_handle: &AppHandle) {
    #[cfg(windows)]
    windows_impl::init(app_handle);

    #[cfg(target_os = "macos")]
    unix_impl::init(app_handle);

    #[cfg(not(any(windows, target_os = "macos")))]
    let _ = app_handle;
}

pub fn shutdown_pi_trigger_listener() {
    #[cfg(windows)]
    windows_impl::shutdown();
}

pub fn get_direct_insert_listener_status() -> DirectInsertListenerStatus {
    #[cfg(windows)]
    {
        return windows_impl::listener_status();
    }

    #[cfg(target_os = "macos")]
    {
        return unix_impl::listener_status();
    }

    #[cfg(not(any(windows, target_os = "macos")))]
    {
        DirectInsertListenerStatus {
            ready: false,
            mode: "unsupported".to_string(),
            detail: Some(
                "Direct Insert trigger listener is not implemented on this platform.".to_string(),
            ),
        }
    }
}

#[cfg(test)]
mod shared_tests {
    use super::{
        build_direct_insert_parts_from_contents, collect_direct_insert_template_variables,
        derive_direct_insert_target, extract_trigger_from_buffer,
        extract_trigger_from_runtime_chars, join_combo_text_parts,
        resolve_direct_insert_lookup_or_clear_invalid_input,
        should_clear_invalid_direct_insert_input, should_suppress_lookup_failed_event,
        DirectInsertPart, DIRECT_INSERT_TEMPLATE_VALUES_CANCELLED_MESSAGE,
    };
    use crate::insert_session::{InsertTargetIdentity, InsertTargetStrength};
    use std::cell::RefCell;
    use std::collections::HashMap;

    fn empty_template_values() -> HashMap<String, String> {
        HashMap::new()
    }

    fn make_content(
        display_id: i64,
        content_type: crate::database::ContentType,
        text_value: Option<&str>,
        image_path: Option<&str>,
        video_path: Option<&str>,
        audio_path: Option<&str>,
    ) -> crate::database::Content {
        crate::database::Content {
            id: display_id,
            display_id,
            library_id: 1,
            content_type,
            text_value: text_value.map(|v| v.to_string()),
            image_path: image_path.map(|v| v.to_string()),
            video_path: video_path.map(|v| v.to_string()),
            audio_path: audio_path.map(|v| v.to_string()),
            note_text: None,
            note_image_path: None,
            tags: vec![],
            is_starred: false,
            position: display_id,
            created_at: 0,
            updated_at: 0,
        }
    }

    #[test]
    fn extract_trigger_parses_single_id() {
        assert_eq!(extract_trigger_from_buffer("*-123"), Some((vec![123], 5)));
    }

    #[test]
    fn extract_trigger_parses_combo_ids() {
        assert_eq!(
            extract_trigger_from_buffer("hello *-3+12+99"),
            Some((vec![3, 12, 99], 9))
        );
    }

    #[test]
    fn extract_trigger_parses_inline_suffix_without_whitespace_boundary() {
        assert_eq!(extract_trigger_from_buffer("333*-56"), Some((vec![56], 4)));
        assert_eq!(
            extract_trigger_from_buffer("333*-56+20"),
            Some((vec![56, 20], 7))
        );
    }

    #[test]
    fn extract_trigger_rejects_invalid_combo_expression() {
        assert_eq!(extract_trigger_from_buffer("*-3++4"), None);
        assert_eq!(extract_trigger_from_buffer("*-3+"), None);
        assert_eq!(extract_trigger_from_buffer("*-3+a"), None);
    }

    #[test]
    fn extract_trigger_accepts_runtime_plus_aliases() {
        assert_eq!(
            extract_trigger_from_buffer("*-56=20"),
            Some((vec![56, 20], 7))
        );
        assert_eq!(
            extract_trigger_from_buffer("*-56＋20"),
            Some((vec![56, 20], 7))
        );
    }

    #[test]
    fn runtime_buffer_capture_extracts_direct_insert_combo_expression() {
        assert_eq!(
            extract_trigger_from_runtime_chars("*-56+20"),
            Some((vec![56, 20], 7))
        );
    }

    #[test]
    fn runtime_buffer_capture_extracts_inline_suffix_expression() {
        assert_eq!(
            extract_trigger_from_runtime_chars("333*-56"),
            Some((vec![56], 4))
        );
        assert_eq!(
            extract_trigger_from_runtime_chars("333*-56+20"),
            Some((vec![56, 20], 7))
        );
    }

    #[test]
    fn extract_trigger_uses_the_last_suffix_token_in_mixed_text() {
        assert_eq!(
            extract_trigger_from_buffer("keep*-12 and replace*-34+55"),
            Some((vec![34, 55], 7))
        );
    }

    #[test]
    fn missing_display_id_errors_clear_invalid_direct_insert_input() {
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
            Err("Failed to load contents by display ID: db unavailable".to_string()),
            8,
            &|count| {
                cleared.borrow_mut().push(count);
                Ok(())
            },
        );

        assert_eq!(
            result,
            Err("Failed to load contents by display ID: db unavailable".to_string())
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
                "Content ID 888 was not found. Failed to clear invalid *- input: backspace failed"
                    .to_string()
            )
        );
    }

    #[test]
    fn invalid_direct_insert_input_detection_matches_missing_display_id_errors() {
        assert!(should_clear_invalid_direct_insert_input(
            "Content ID 888 was not found."
        ));
        assert!(!should_clear_invalid_direct_insert_input(
            "Failed to load contents by display ID: db unavailable"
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
            "Failed to load contents by display ID: db unavailable"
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
    fn collect_direct_insert_template_variables_preserves_display_id_order() {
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

#[cfg(windows)]
mod windows_impl {
    use super::{
        append_buffer_char_with_limit, clear_runtime_input_buffer,
        create_initial_direct_insert_enabled, derive_direct_insert_target, execute_trigger_job,
        extract_trigger_from_buffer, run_trigger_worker_loop, set_runtime_direct_insert_enabled,
        DirectInsertListenerStatus, InsertTargetStrength, FOCUS_CHANGED_ERROR_MESSAGE,
    };
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
    use std::sync::mpsc::{self, Sender};
    use std::sync::{Mutex, OnceLock};
    use std::thread;
    use tauri::AppHandle;
    use windows::Win32::Foundation::{HINSTANCE, HWND, LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, SendInput, INPUT, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP,
        VIRTUAL_KEY,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, DispatchMessageW, GetForegroundWindow, GetMessageW,
        GetWindowThreadProcessId, PostThreadMessageW, SetWindowsHookExW, TranslateMessage,
        UnhookWindowsHookEx, KBDLLHOOKSTRUCT, MSG, WH_KEYBOARD_LL, WM_KEYDOWN, WM_QUIT,
        WM_SYSKEYDOWN,
    };

    const LLKHF_INJECTED_FLAG: u32 = 0x10;

    const VK_BACK_CODE: u32 = 0x08;
    const VK_RETURN_CODE: u32 = 0x0D;
    const VK_SPACE_CODE: u32 = 0x20;
    const VK_SHIFT_CODE: i32 = 0x10;
    const VK_CONTROL_CODE: i32 = 0x11;
    const VK_MENU_CODE: i32 = 0x12;
    const VK_LWIN_CODE: i32 = 0x5B;
    const VK_RWIN_CODE: i32 = 0x5C;
    const VK_SUBTRACT_CODE: u32 = 0x6D;
    const VK_ADD_CODE: u32 = 0x6B;
    const VK_MULTIPLY_CODE: u32 = 0x6A;
    const VK_OEM_MINUS_CODE: u32 = 0xBD;
    const VK_OEM_PLUS_CODE: u32 = 0xBB;

    #[derive(Debug, Clone)]
    struct TriggerJob {
        display_ids: Vec<i64>,
        token_length: usize,
        foreground_hwnd: isize,
    }

    struct PiTriggerRuntime {
        sender: Sender<TriggerJob>,
        input_buffer: Mutex<String>,
        last_foreground_hwnd: Mutex<isize>,
        direct_insert_enabled: AtomicBool,
    }

    struct HookLoopState {
        thread_id: AtomicU32,
        shutdown_requested: AtomicBool,
    }

    static PI_RUNTIME: OnceLock<PiTriggerRuntime> = OnceLock::new();
    static ALLOW_INJECTED_DIRECT_INSERT: OnceLock<bool> = OnceLock::new();
    static HOOK_LOOP_STATE: OnceLock<HookLoopState> = OnceLock::new();

    fn hook_loop_state() -> &'static HookLoopState {
        HOOK_LOOP_STATE.get_or_init(|| HookLoopState {
            thread_id: AtomicU32::new(0),
            shutdown_requested: AtomicBool::new(false),
        })
    }

    fn allow_injected_direct_insert() -> bool {
        *ALLOW_INJECTED_DIRECT_INSERT.get_or_init(|| {
            std::env::var("PI_ALLOW_INJECTED_DIRECT_INSERT")
                .map(|value| {
                    let normalized = value.trim().to_ascii_lowercase();
                    matches!(normalized.as_str(), "1" | "true" | "yes" | "on")
                })
                .unwrap_or(false)
        })
    }

    pub(super) fn listener_status() -> DirectInsertListenerStatus {
        DirectInsertListenerStatus {
            ready: PI_RUNTIME.get().is_some(),
            mode: "native-hook".to_string(),
            detail: Some(
                "Windows uses the native low-level keyboard hook for Direct Insert triggers."
                    .to_string(),
            ),
        }
    }

    pub(super) fn set_direct_insert_enabled(enabled: bool) {
        set_runtime_direct_insert_enabled(
            PI_RUNTIME.get(),
            |runtime| &runtime.direct_insert_enabled,
            enabled,
        );
    }

    pub(super) fn shutdown() {
        let state = hook_loop_state();
        state.shutdown_requested.store(true, Ordering::SeqCst);

        let thread_id = state.thread_id.load(Ordering::SeqCst);
        if thread_id == 0 {
            eprintln!("[pi_trigger] Shutdown requested before keyboard hook loop became ready");
            return;
        }

        let post_result = unsafe { PostThreadMessageW(thread_id, WM_QUIT, WPARAM(0), LPARAM(0)) };
        if post_result.is_ok() {
            eprintln!(
                "[pi_trigger] Shutdown requested for keyboard hook loop thread_id={} via WM_QUIT",
                thread_id
            );
        } else if let Err(error) = post_result {
            eprintln!(
                "[pi_trigger] Failed to post WM_QUIT to keyboard hook loop thread_id={}: {}",
                thread_id, error
            );
        }
    }

    pub(super) fn init(app_handle: &AppHandle) {
        if PI_RUNTIME.get().is_some() {
            return;
        }

        let (sender, receiver) = mpsc::channel::<TriggerJob>();

        if PI_RUNTIME
            .set(PiTriggerRuntime {
                sender,
                input_buffer: Mutex::new(String::new()),
                last_foreground_hwnd: Mutex::new(0),
                direct_insert_enabled: create_initial_direct_insert_enabled(app_handle),
            })
            .is_err()
        {
            return;
        }

        let worker_app = app_handle.clone();
        thread::spawn(move || run_trigger_worker_loop(worker_app, receiver, process_trigger_job));
        thread::spawn(install_keyboard_hook_loop);

        if allow_injected_direct_insert() {
            eprintln!(
                "[pi_trigger] PI_ALLOW_INJECTED_DIRECT_INSERT enabled; accepting injected keyboard events for Direct Insert diagnostics"
            );
        }
        eprintln!("[pi_trigger] Global *- trigger listener initialized");
    }

    fn process_trigger_job(app_handle: &AppHandle, job: TriggerJob) -> Result<(), String> {
        let TriggerJob {
            display_ids,
            token_length,
            foreground_hwnd,
        } = job;

        eprintln!(
            "[pi_trigger] Processing trigger job ids={:?}, token_length={}, foreground_hwnd=0x{:x}",
            display_ids, token_length, foreground_hwnd
        );

        execute_trigger_job(
            app_handle,
            &display_ids,
            token_length,
            derive_direct_insert_target(
                Some(&foreground_hwnd.to_string()),
                InsertTargetStrength::Strong,
            ),
            move || {
                if !is_same_foreground_window(foreground_hwnd) {
                    return Err(FOCUS_CHANGED_ERROR_MESSAGE.to_string());
                }
                Ok(())
            },
            simulate_backspace,
        )
    }

    fn simulate_backspace(count: usize) -> Result<(), String> {
        if count == 0 {
            return Ok(());
        }

        let mut inputs = Vec::with_capacity(count * 2);

        for _ in 0..count {
            let mut down = INPUT {
                r#type: INPUT_KEYBOARD,
                ..Default::default()
            };
            down.Anonymous.ki = KEYBDINPUT {
                wVk: VIRTUAL_KEY(VK_BACK_CODE as u16),
                ..Default::default()
            };
            inputs.push(down);

            let mut up = INPUT {
                r#type: INPUT_KEYBOARD,
                ..Default::default()
            };
            up.Anonymous.ki = KEYBDINPUT {
                wVk: VIRTUAL_KEY(VK_BACK_CODE as u16),
                dwFlags: KEYEVENTF_KEYUP,
                ..Default::default()
            };
            inputs.push(up);
        }

        let sent = unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
        if sent as usize == inputs.len() {
            Ok(())
        } else {
            Err("Failed to remove *- trigger text from target input".to_string())
        }
    }

    fn install_keyboard_hook_loop() {
        let state = hook_loop_state();
        state
            .thread_id
            .store(unsafe { GetCurrentThreadId() }, Ordering::SeqCst);
        state.shutdown_requested.store(false, Ordering::SeqCst);

        let hook = match unsafe {
            SetWindowsHookExW(
                WH_KEYBOARD_LL,
                Some(low_level_keyboard_proc),
                HINSTANCE::default(),
                0,
            )
        } {
            Ok(hook) => hook,
            Err(error) => {
                state.thread_id.store(0, Ordering::SeqCst);
                eprintln!(
                    "[pi_trigger] Failed to install low-level keyboard hook: {}",
                    error
                );
                return;
            }
        };

        let mut message = MSG::default();
        loop {
            let result = unsafe { GetMessageW(&mut message, HWND(std::ptr::null_mut()), 0, 0) };
            if result.0 == -1 {
                eprintln!("[pi_trigger] Keyboard hook message loop failed");
                break;
            }
            if result.0 == 0 {
                if state.shutdown_requested.load(Ordering::SeqCst) {
                    eprintln!("[pi_trigger] Keyboard hook message loop received shutdown signal");
                }
                break;
            }
            unsafe {
                let _ = TranslateMessage(&message);
                DispatchMessageW(&message);
            }
        }

        unsafe {
            let _ = UnhookWindowsHookEx(hook);
        }
        state.thread_id.store(0, Ordering::SeqCst);
        state.shutdown_requested.store(false, Ordering::SeqCst);
        eprintln!("[pi_trigger] Keyboard hook loop stopped and unhooked cleanly");
    }

    unsafe extern "system" fn low_level_keyboard_proc(
        n_code: i32,
        w_param: WPARAM,
        l_param: LPARAM,
    ) -> LRESULT {
        if n_code < 0 {
            return CallNextHookEx(None, n_code, w_param, l_param);
        }

        let message = w_param.0 as u32;
        if message != WM_KEYDOWN && message != WM_SYSKEYDOWN {
            return CallNextHookEx(None, n_code, w_param, l_param);
        }

        let keyboard = &*(l_param.0 as *const KBDLLHOOKSTRUCT);
        let is_injected = (keyboard.flags.0 & LLKHF_INJECTED_FLAG) != 0;
        if is_injected && !allow_injected_direct_insert() {
            return CallNextHookEx(None, n_code, w_param, l_param);
        }

        let runtime = match PI_RUNTIME.get() {
            Some(runtime) => runtime,
            None => return CallNextHookEx(None, n_code, w_param, l_param),
        };

        if !runtime.direct_insert_enabled.load(Ordering::Relaxed) {
            clear_runtime_input_buffer(runtime, |rt| &rt.input_buffer);
            return CallNextHookEx(None, n_code, w_param, l_param);
        }

        if is_current_process_foreground_window() {
            clear_runtime_input_buffer(runtime, |rt| &rt.input_buffer);
            return CallNextHookEx(None, n_code, w_param, l_param);
        }

        let foreground_hwnd = GetForegroundWindow().0 as isize;
        refresh_foreground_window(runtime, foreground_hwnd);

        let vk_code = keyboard.vkCode;

        if vk_code == VK_RETURN_CODE {
            let mut swallow_enter = false;
            if let Ok(mut buffer) = runtime.input_buffer.lock() {
                let captured_buffer = buffer.clone();
                if let Some((display_ids, token_length)) = extract_trigger_from_buffer(&buffer) {
                    eprintln!(
                        "[pi_trigger] Enter matched trigger buffer={:?}, ids={:?}, token_length={}, injected={}",
                        captured_buffer, display_ids, token_length, is_injected
                    );
                    let job = TriggerJob {
                        display_ids,
                        token_length,
                        foreground_hwnd,
                    };
                    swallow_enter = runtime.sender.send(job).is_ok();
                } else if captured_buffer.contains("*-") {
                    eprintln!(
                        "[pi_trigger] Enter did not match trigger buffer={:?}, injected={}",
                        captured_buffer, is_injected
                    );
                }
                buffer.clear();
            }

            if swallow_enter {
                return LRESULT(1);
            }
            return CallNextHookEx(None, n_code, w_param, l_param);
        }

        if is_shortcut_modifier_pressed() {
            return CallNextHookEx(None, n_code, w_param, l_param);
        }

        if vk_code == VK_BACK_CODE {
            if let Ok(mut buffer) = runtime.input_buffer.lock() {
                buffer.pop();
            }
            return CallNextHookEx(None, n_code, w_param, l_param);
        }

        if let Some(ch) = map_vk_to_char(vk_code, is_shift_pressed()) {
            if let Ok(mut buffer) = runtime.input_buffer.lock() {
                append_buffer_char_with_limit(&mut buffer, ch);
            }
        }

        CallNextHookEx(None, n_code, w_param, l_param)
    }

    fn refresh_foreground_window(runtime: &PiTriggerRuntime, foreground_hwnd: isize) {
        if let Ok(mut last_hwnd) = runtime.last_foreground_hwnd.lock() {
            if *last_hwnd != foreground_hwnd {
                *last_hwnd = foreground_hwnd;
                clear_runtime_input_buffer(runtime, |rt| &rt.input_buffer);
            }
        }
    }

    fn map_vk_to_char(vk_code: u32, shift_pressed: bool) -> Option<char> {
        const SHIFTED_DIGITS: [char; 10] = [')', '!', '@', '#', '$', '%', '^', '&', '*', '('];

        match vk_code {
            0x30..=0x39 => {
                let digit = (vk_code - 0x30) as usize;
                Some(if shift_pressed {
                    SHIFTED_DIGITS[digit]
                } else {
                    (b'0' + digit as u8) as char
                })
            }
            0x41..=0x5A => Some((vk_code as u8 as char).to_ascii_lowercase()),
            0x60..=0x69 => Some((b'0' + (vk_code - 0x60) as u8) as char),
            VK_OEM_MINUS_CODE | VK_SUBTRACT_CODE => Some('-'),
            VK_ADD_CODE => Some('+'),
            VK_MULTIPLY_CODE => Some('*'),
            VK_OEM_PLUS_CODE => Some(if shift_pressed { '+' } else { '=' }),
            VK_SPACE_CODE => Some(' '),
            _ => None,
        }
    }

    fn is_current_process_foreground_window() -> bool {
        let foreground = unsafe { GetForegroundWindow() };
        if foreground.0.is_null() {
            return false;
        }

        let mut process_id: u32 = 0;
        unsafe {
            let _ = GetWindowThreadProcessId(foreground, Some(&mut process_id));
        }
        process_id == std::process::id()
    }

    fn is_same_foreground_window(expected_hwnd: isize) -> bool {
        let current = unsafe { GetForegroundWindow() }.0 as isize;
        current == expected_hwnd
    }

    fn is_key_pressed(vk_code: i32) -> bool {
        unsafe { GetAsyncKeyState(vk_code) < 0 }
    }

    fn is_shift_pressed() -> bool {
        is_key_pressed(VK_SHIFT_CODE)
    }

    fn is_shortcut_modifier_pressed() -> bool {
        is_key_pressed(VK_CONTROL_CODE)
            || is_key_pressed(VK_MENU_CODE)
            || is_key_pressed(VK_LWIN_CODE)
            || is_key_pressed(VK_RWIN_CODE)
    }

    #[cfg(test)]
    mod tests {
        use super::super::extract_trigger_from_runtime_chars;
        use super::extract_trigger_from_buffer;

        #[test]
        fn extract_trigger_accepts_hash_dash_pattern() {
            let result = extract_trigger_from_buffer("*-123");
            assert_eq!(result, Some((vec![123], 5)));
        }

        #[test]
        fn extract_trigger_accepts_pattern_after_whitespace() {
            let result = extract_trigger_from_buffer("hello *-42");
            assert_eq!(result, Some((vec![42], 4)));
        }

        #[test]
        fn extract_trigger_accepts_pattern_without_whitespace_boundary() {
            let result = extract_trigger_from_buffer("333*-42");
            assert_eq!(result, Some((vec![42], 4)));
        }

        #[test]
        fn extract_trigger_accepts_combo_pattern() {
            let result = extract_trigger_from_buffer("*-12+57+309");
            assert_eq!(result, Some((vec![12, 57, 309], 11)));
        }

        #[test]
        fn extract_trigger_uses_only_the_suffix_token_length() {
            assert_eq!(extract_trigger_from_buffer("ab*-42"), Some((vec![42], 4)));
        }

        #[test]
        fn extract_trigger_rejects_non_numeric_id() {
            assert_eq!(extract_trigger_from_buffer("*-abc"), None);
        }

        #[test]
        fn extract_trigger_rejects_non_positive_id() {
            assert_eq!(extract_trigger_from_buffer("*-0"), None);
        }

        #[test]
        fn extract_trigger_rejects_invalid_combo_segments() {
            assert_eq!(extract_trigger_from_buffer("*-12+"), None);
            assert_eq!(extract_trigger_from_buffer("*-12++3"), None);
            assert_eq!(extract_trigger_from_buffer("*-12+a"), None);
        }

        #[test]
        fn extract_trigger_accepts_runtime_plus_aliases() {
            assert_eq!(
                extract_trigger_from_buffer("*-56=20"),
                Some((vec![56, 20], 7))
            );
            assert_eq!(
                extract_trigger_from_buffer("*-56＋20"),
                Some((vec![56, 20], 7))
            );
        }

        #[test]
        fn runtime_buffer_capture_extracts_direct_insert_combo_expression() {
            assert_eq!(
                extract_trigger_from_runtime_chars("*-56+20"),
                Some((vec![56, 20], 7))
            );
        }

        #[test]
        fn runtime_buffer_capture_extracts_inline_suffix_expression() {
            assert_eq!(
                extract_trigger_from_runtime_chars("333*-42"),
                Some((vec![42], 4))
            );
        }

        #[test]
        fn extract_trigger_prefers_last_suffix_token() {
            assert_eq!(
                extract_trigger_from_buffer("keep*-12 and replace*-34+55"),
                Some((vec![34, 55], 7))
            );
        }
    }
}

#[cfg(target_os = "macos")]
mod unix_impl {
    use super::{
        append_buffer_char_with_limit, clear_runtime_input_buffer,
        create_initial_direct_insert_enabled, execute_trigger_job, extract_trigger_from_buffer,
        run_trigger_worker_loop, set_runtime_direct_insert_enabled, DirectInsertListenerStatus,
        InsertTargetIdentity, InsertTargetStrength, FOCUS_CHANGED_ERROR_MESSAGE,
    };
    use rdev::{grab, listen, simulate, Event, EventType, Key};
    use std::process::Command;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::mpsc::{self, Sender};
    use std::sync::{Mutex, OnceLock};
    use std::thread;
    use std::time::{Duration, Instant};
    use tauri::AppHandle;

    const BUFFER_IDLE_RESET: Duration = Duration::from_secs(8);

    #[derive(Debug, Clone)]
    struct TriggerJob {
        display_ids: Vec<i64>,
        token_length: usize,
        focus_target: Option<InsertTargetIdentity>,
    }

    #[derive(Default)]
    struct ModifierState {
        ctrl: bool,
        alt: bool,
        meta: bool,
        shift: bool,
    }

    struct PiTriggerRuntime {
        sender: Sender<TriggerJob>,
        input_buffer: Mutex<String>,
        direct_insert_enabled: AtomicBool,
        capture_suspended: AtomicBool,
        modifiers: Mutex<ModifierState>,
        last_input_at: Mutex<Option<Instant>>,
    }

    static PI_RUNTIME: OnceLock<PiTriggerRuntime> = OnceLock::new();
    static LISTENER_STATUS: OnceLock<Mutex<DirectInsertListenerStatus>> = OnceLock::new();

    fn listener_status_state() -> &'static Mutex<DirectInsertListenerStatus> {
        LISTENER_STATUS.get_or_init(|| {
            Mutex::new(DirectInsertListenerStatus {
                ready: false,
                mode: "starting".to_string(),
                detail: Some("Direct Insert listener is still starting.".to_string()),
            })
        })
    }

    fn update_listener_status(ready: bool, mode: &str, detail: Option<String>) {
        if let Ok(mut status) = listener_status_state().lock() {
            *status = DirectInsertListenerStatus {
                ready,
                mode: mode.to_string(),
                detail,
            };
        }
    }

    pub(super) fn listener_status() -> DirectInsertListenerStatus {
        listener_status_state()
            .lock()
            .map(|status| status.clone())
            .unwrap_or(DirectInsertListenerStatus {
                ready: false,
                mode: "unknown".to_string(),
                detail: Some(
                    "Direct Insert listener status is temporarily unavailable.".to_string(),
                ),
            })
    }

    pub(super) fn set_direct_insert_enabled(enabled: bool) {
        set_runtime_direct_insert_enabled(
            PI_RUNTIME.get(),
            |runtime| &runtime.direct_insert_enabled,
            enabled,
        );
    }

    pub(super) fn init(app_handle: &AppHandle) {
        if PI_RUNTIME.get().is_some() {
            return;
        }

        let (sender, receiver) = mpsc::channel::<TriggerJob>();

        if PI_RUNTIME
            .set(PiTriggerRuntime {
                sender,
                input_buffer: Mutex::new(String::new()),
                direct_insert_enabled: create_initial_direct_insert_enabled(app_handle),
                capture_suspended: AtomicBool::new(false),
                modifiers: Mutex::new(ModifierState::default()),
                last_input_at: Mutex::new(None),
            })
            .is_err()
        {
            return;
        }

        update_listener_status(
            false,
            "starting",
            Some("Direct Insert listener is starting for macOS.".to_string()),
        );

        let worker_app = app_handle.clone();
        thread::spawn(move || run_trigger_worker_loop(worker_app, receiver, process_trigger_job));
        thread::spawn(listener_loop);

        eprintln!("[pi_trigger] Global *- trigger listener initialized (macOS)");
    }

    fn listener_loop() {
        update_listener_status(
            true,
            "grab",
            Some("Direct Insert listener is using global keyboard grab mode.".to_string()),
        );
        let grab_result = grab(|event| {
            if handle_event(event.clone(), true) {
                None
            } else {
                Some(event)
            }
        });

        if let Err(error) = grab_result {
            update_listener_status(
                false,
                "grab-failed",
                Some(format!("Global keyboard grab failed: {}", error)),
            );
            eprintln!(
                "[pi_trigger] Global keyboard grab unavailable ({}). Falling back to passive listener.",
                error
            );
            update_listener_status(
                true,
                "listen",
                Some("Direct Insert listener is using passive keyboard listener mode.".to_string()),
            );
            if let Err(listen_error) = listen(|event| {
                let _ = handle_event(event, false);
            }) {
                update_listener_status(
                    false,
                    "unavailable",
                    Some(format!(
                        "Direct Insert listener failed in both grab and passive modes: {}",
                        listen_error
                    )),
                );
                eprintln!(
                    "[pi_trigger] Failed to start passive keyboard listener: {}",
                    listen_error
                );
            }
        }
    }

    fn handle_event(event: Event, can_swallow_enter: bool) -> bool {
        let runtime = match PI_RUNTIME.get() {
            Some(runtime) => runtime,
            None => return false,
        };

        match event.event_type {
            EventType::KeyPress(key) => {
                handle_key_press(runtime, key, event.name.as_deref(), can_swallow_enter)
            }
            EventType::KeyRelease(key) => {
                update_modifier_state(runtime, key, false);
                false
            }
            _ => false,
        }
    }

    fn handle_key_press(
        runtime: &PiTriggerRuntime,
        key: Key,
        key_name: Option<&str>,
        can_swallow_enter: bool,
    ) -> bool {
        if runtime.capture_suspended.load(Ordering::Relaxed) {
            return false;
        }

        update_modifier_state(runtime, key, true);

        if !runtime.direct_insert_enabled.load(Ordering::Relaxed) {
            clear_runtime_input_buffer(runtime, |rt| &rt.input_buffer);
            touch_last_input(runtime);
            return false;
        }

        if is_current_process_foreground_window() {
            clear_runtime_input_buffer(runtime, |rt| &rt.input_buffer);
            touch_last_input(runtime);
            return false;
        }

        reset_buffer_if_idle(runtime);

        if matches!(key, Key::Return | Key::KpReturn) {
            let mut swallow_enter = false;
            if let Ok(mut buffer) = runtime.input_buffer.lock() {
                if let Some((display_ids, token_length)) = extract_trigger_from_buffer(&buffer) {
                    let job = TriggerJob {
                        display_ids,
                        token_length,
                        focus_target: current_focus_target(),
                    };
                    swallow_enter = runtime.sender.send(job).is_ok() && can_swallow_enter;
                }
                buffer.clear();
            }

            touch_last_input(runtime);
            return swallow_enter;
        }

        if key == Key::Backspace {
            if let Ok(mut buffer) = runtime.input_buffer.lock() {
                buffer.pop();
            }
            touch_last_input(runtime);
            return false;
        }

        if has_blocking_modifier(runtime) {
            touch_last_input(runtime);
            return false;
        }

        if let Some(ch) = map_keypress_to_char(key_name, key, is_shift_pressed(runtime)) {
            if let Ok(mut buffer) = runtime.input_buffer.lock() {
                append_buffer_char_with_limit(&mut buffer, ch);
            }
            touch_last_input(runtime);
        }

        false
    }

    fn process_trigger_job(app_handle: &AppHandle, job: TriggerJob) -> Result<(), String> {
        let TriggerJob {
            display_ids,
            token_length,
            focus_target,
        } = job;

        let _capture_guard = InputCaptureSuspendGuard::new();
        execute_trigger_job(
            app_handle,
            &display_ids,
            token_length,
            focus_target.clone(),
            move || {
                if let Some(expected_target) = focus_target.as_ref() {
                    if let Some(current_target) = current_focus_target() {
                        if current_target != *expected_target {
                            return Err(FOCUS_CHANGED_ERROR_MESSAGE.to_string());
                        }
                    }
                }
                Ok(())
            },
            simulate_backspace,
        )
    }

    fn simulate_backspace(count: usize) -> Result<(), String> {
        if count == 0 {
            return Ok(());
        }

        let primary_result = simulate_backspace_with_rdev(count);
        if primary_result.is_ok() {
            return Ok(());
        }

        #[cfg(target_os = "macos")]
        {
            return simulate_backspace_with_osascript(count).map_err(|fallback_error| {
                format!(
                    "{}; fallback failed: {}",
                    primary_result
                        .err()
                        .unwrap_or_else(|| "backspace simulation failed".to_string()),
                    fallback_error
                )
            });
        }

        Err(primary_result
            .err()
            .unwrap_or_else(|| "backspace simulation failed".to_string()))
    }

    fn simulate_backspace_with_rdev(count: usize) -> Result<(), String> {
        for _ in 0..count {
            simulate(&EventType::KeyPress(Key::Backspace))
                .map_err(map_simulate_error("Backspace press"))?;
            simulate(&EventType::KeyRelease(Key::Backspace))
                .map_err(map_simulate_error("Backspace release"))?;
            thread::sleep(Duration::from_millis(2));
        }
        Ok(())
    }

    fn map_simulate_error(stage: &'static str) -> impl Fn(rdev::SimulateError) -> String {
        move |_| format!("Failed to simulate {}", stage)
    }

    #[cfg(target_os = "macos")]
    fn simulate_backspace_with_osascript(count: usize) -> Result<(), String> {
        let script = format!(
            "tell application \"System Events\"\nrepeat {} times\nkey code 51\nend repeat\nend tell",
            count
        );
        let output = Command::new("osascript")
            .arg("-e")
            .arg(script)
            .output()
            .map_err(|error| format!("Failed to execute osascript for Backspace: {}", error))?;

        if output.status.success() {
            Ok(())
        } else {
            let stderr = String::from_utf8_lossy(&output.stderr);
            Err(format!(
                "osascript Backspace simulation failed: {}",
                stderr.trim()
            ))
        }
    }

    fn touch_last_input(runtime: &PiTriggerRuntime) {
        if let Ok(mut last_input_at) = runtime.last_input_at.lock() {
            *last_input_at = Some(Instant::now());
        }
    }

    fn reset_buffer_if_idle(runtime: &PiTriggerRuntime) {
        let should_reset = if let Ok(last_input_at) = runtime.last_input_at.lock() {
            last_input_at
                .map(|instant| instant.elapsed() > BUFFER_IDLE_RESET)
                .unwrap_or(false)
        } else {
            false
        };

        if should_reset {
            clear_runtime_input_buffer(runtime, |rt| &rt.input_buffer);
        }
    }

    fn has_blocking_modifier(runtime: &PiTriggerRuntime) -> bool {
        if let Ok(modifiers) = runtime.modifiers.lock() {
            modifiers.ctrl || modifiers.alt || modifiers.meta
        } else {
            false
        }
    }

    fn is_shift_pressed(runtime: &PiTriggerRuntime) -> bool {
        if let Ok(modifiers) = runtime.modifiers.lock() {
            modifiers.shift
        } else {
            false
        }
    }

    fn update_modifier_state(runtime: &PiTriggerRuntime, key: Key, pressed: bool) {
        if let Ok(mut modifiers) = runtime.modifiers.lock() {
            match key {
                Key::ControlLeft | Key::ControlRight => modifiers.ctrl = pressed,
                Key::Alt | Key::AltGr => modifiers.alt = pressed,
                Key::MetaLeft | Key::MetaRight => modifiers.meta = pressed,
                Key::ShiftLeft | Key::ShiftRight => modifiers.shift = pressed,
                _ => {}
            }
        }
    }

    fn map_keypress_to_char(key_name: Option<&str>, key: Key, shift_pressed: bool) -> Option<char> {
        if let Some(name) = key_name {
            let mut chars = name.chars();
            if let Some(ch) = chars.next() {
                if chars.next().is_none() && !ch.is_control() {
                    return Some(ch);
                }
            }
        }

        fn map_key_to_digit(key: Key) -> Option<char> {
            match key {
                Key::Num0 | Key::Kp0 => Some('0'),
                Key::Num1 | Key::Kp1 => Some('1'),
                Key::Num2 | Key::Kp2 => Some('2'),
                Key::Num3 | Key::Kp3 => Some('3'),
                Key::Num4 | Key::Kp4 => Some('4'),
                Key::Num5 | Key::Kp5 => Some('5'),
                Key::Num6 | Key::Kp6 => Some('6'),
                Key::Num7 | Key::Kp7 => Some('7'),
                Key::Num8 | Key::Kp8 => Some('8'),
                Key::Num9 | Key::Kp9 => Some('9'),
                _ => None,
            }
        }

        match key {
            Key::Space => Some(' '),
            Key::Minus | Key::KpMinus => Some('-'),
            Key::KpPlus => Some('+'),
            Key::KpAsterisk => Some('*'),
            Key::Equal => Some(if shift_pressed { '+' } else { '=' }),
            _ => map_key_to_digit(key),
        }
    }

    fn is_current_process_foreground_window() -> bool {
        match current_focus_process_id() {
            Some(process_id) => process_id == std::process::id(),
            None => false,
        }
    }

    #[cfg(target_os = "macos")]
    fn current_focus_process_id() -> Option<u32> {
        crate::shortcut::get_foreground_window_info_internal()
            .window_handle
            .as_deref()
            .and_then(|window_handle| window_handle.strip_prefix("pid:"))
            .and_then(|raw_pid| raw_pid.trim().parse::<u32>().ok())
            .or_else(|| {
                run_command_capture(
                    "osascript",
                    &[
                        "-e",
                        "tell application \"System Events\" to get unix id of first process whose frontmost is true",
                    ],
                )
                .and_then(|raw| raw.trim().parse::<u32>().ok())
            })
    }

    #[cfg(target_os = "macos")]
    fn current_focus_target() -> Option<InsertTargetIdentity> {
        let foreground = crate::shortcut::get_foreground_window_info_internal();
        crate::insert_session::derive_focus_target(&foreground)
    }

    fn run_command_capture(command: &str, args: &[&str]) -> Option<String> {
        let output = Command::new(command).args(args).output().ok()?;
        if !output.status.success() {
            return None;
        }
        let value = String::from_utf8(output.stdout).ok()?;
        if value.trim().is_empty() {
            None
        } else {
            Some(value)
        }
    }

    struct InputCaptureSuspendGuard {
        resume_needed: bool,
    }

    impl InputCaptureSuspendGuard {
        fn new() -> Self {
            let mut resume_needed = false;
            if let Some(runtime) = PI_RUNTIME.get() {
                runtime.capture_suspended.store(true, Ordering::Relaxed);
                resume_needed = true;
            }
            Self { resume_needed }
        }
    }

    impl Drop for InputCaptureSuspendGuard {
        fn drop(&mut self) {
            if !self.resume_needed {
                return;
            }
            if let Some(runtime) = PI_RUNTIME.get() {
                runtime.capture_suspended.store(false, Ordering::Relaxed);
            }
        }
    }
}
