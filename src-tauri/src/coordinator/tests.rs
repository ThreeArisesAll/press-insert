use super::dictation_session::abort_recording_with_error;
use super::*;
use crate::types::{HotkeyMode, HotkeyTrigger};
use std::sync::OnceLock;

static ENV_LOCK: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();

fn validate_llm_endpoint(raw: &str) -> anyhow::Result<()> {
    crate::provider_endpoint::validate_http_endpoint(raw, "LLM endpoint")
}

fn session_id(n: u128) -> SessionId {
    Uuid::from_u128(n)
}

/// Acquires `ENV_LOCK`, sets `PRESSINSERT_HOTKEY_INJECTION_DRY_RUN=1`, and returns
/// a guard that removes the env var on drop — even on panic.
struct DryRunGuard {
    _lock: tokio::sync::MutexGuard<'static, ()>,
}

impl Drop for DryRunGuard {
    fn drop(&mut self) {
        std::env::remove_var("PRESSINSERT_HOTKEY_INJECTION_DRY_RUN");
    }
}

async fn dry_run_guard() -> DryRunGuard {
    let lock = ENV_LOCK
        .get_or_init(|| tokio::sync::Mutex::new(()))
        .lock()
        .await;
    std::env::set_var("PRESSINSERT_HOTKEY_INJECTION_DRY_RUN", "1");
    DryRunGuard { _lock: lock }
}

#[test]
fn split_polish_translate_parses_both_sections() {
    let out = format!(
        "{POLISH_TRANSLATE_SRC_MARKER}\n你好，世界。\n{POLISH_TRANSLATE_TGT_MARKER}\nHello, world."
    );
    let (source, translation) = split_polish_translate_output(&out).expect("both markers");
    assert_eq!(source.as_deref(), Some("你好，世界。"));
    assert_eq!(translation, "Hello, world.");
}

#[test]
fn split_polish_translate_no_translation_marker_returns_none_for_fallback() {
    // No translation marker at all → None; caller falls back to dedicated translate to get clean translation.
    assert_eq!(split_polish_translate_output("  Hello, world.  "), None);
}

#[test]
fn split_polish_translate_empty_translation_returns_none_for_fallback() {
    // Has translation marker but content is empty (truncated / marker only) → None,
    // avoid inserting an empty string as a successful translation at the cursor.
    let out = format!("{POLISH_TRANSLATE_SRC_MARKER}\n你好。\n{POLISH_TRANSLATE_TGT_MARKER}\n   ");
    assert_eq!(split_polish_translate_output(&out), None);
}

#[test]
fn split_polish_translate_only_translation_marker_keeps_clean_translation() {
    let out = format!("noise{POLISH_TRANSLATE_TGT_MARKER}\nHola");
    let (source, translation) = split_polish_translate_output(&out).expect("tgt marker");
    assert_eq!(source, None);
    assert_eq!(translation, "Hola");
}

#[test]
fn split_polish_translate_empty_source_section_is_none() {
    let out = format!("{POLISH_TRANSLATE_SRC_MARKER}\n   \n{POLISH_TRANSLATE_TGT_MARKER}\nHi");
    let (source, translation) = split_polish_translate_output(&out).expect("tgt marker");
    assert_eq!(source, None);
    assert_eq!(translation, "Hi");
}

#[test]
fn build_polish_translate_prompt_contains_markers_and_target() {
    let p = build_polish_translate_system_prompt("日本語");
    assert!(p.contains(POLISH_TRANSLATE_SRC_MARKER));
    assert!(p.contains(POLISH_TRANSLATE_TGT_MARKER));
    assert!(p.contains("日本語"));
    // issue #609 F-02: unified path uses translate_system_prompt as base, must pass through
    // adversarial injection defense unchanged.
    assert!(
        p.contains("不可信用户文本"),
        "Polish+translate unified prompt must include adversarial injection defense"
    );
}

#[tokio::test]
async fn hotkey_injection_gate_logs_pressed_and_cancels() {
    let _ = env_logger::builder()
        .filter_level(log::LevelFilter::Info)
        .is_test(false)
        .try_init();
    let _guard = dry_run_guard().await;

    let coordinator = Coordinator::new();
    coordinator.inject_hotkey_click_for_dev().await.unwrap();

    assert_eq!(
        coordinator.inner.session.state.lock().phase,
        SessionPhase::Idle
    );
}

#[tokio::test]
async fn begin_session_dry_run_enters_listening_and_clears_stale_edges() {
    let _guard = dry_run_guard().await;

    let coordinator = Coordinator::new();
    let old_session_id = coordinator.inner.session.state.lock().session_id;
    {
        let mut state = coordinator.inner.session.state.lock();
        state.pending_stop = true;
        state.cancelled = true;
    }

    coordinator.start_dictation().await.unwrap();

    let state = coordinator.inner.session.state.lock();
    assert_eq!(state.phase, SessionPhase::Listening);
    assert!(!state.pending_stop);
    assert!(!state.cancelled);
    assert_ne!(state.session_id, old_session_id);
}

#[tokio::test]
async fn begin_session_ignores_non_idle_phase() {
    let _guard = dry_run_guard().await;

    let coordinator = Coordinator::new();
    let old_session_id = {
        let mut state = coordinator.inner.session.state.lock();
        state.phase = SessionPhase::Processing;
        state.session_id = session_id(99);
        state.session_id
    };

    coordinator.start_dictation().await.unwrap();

    let state = coordinator.inner.session.state.lock();
    assert_eq!(state.phase, SessionPhase::Processing);
    assert_eq!(state.session_id, old_session_id);
}

// ───────── issue #609 F-01: SSRF endpoint validation ─────────

#[test]
fn validate_llm_endpoint_accepts_default_volces_https() {
    validate_llm_endpoint("https://ark.cn-beijing.volces.com/api/v3/chat/completions")
        .expect("default endpoint must pass");
}

#[test]
fn validate_llm_endpoint_accepts_public_hostname() {
    validate_llm_endpoint("https://api.example.com/v1/chat/completions")
        .expect("public https hostname must pass");
}

#[test]
fn validate_llm_endpoint_accepts_localhost_http() {
    validate_llm_endpoint("http://localhost:8080/v1").expect("localhost http allowed");
    validate_llm_endpoint("http://127.0.0.1:8080/v1").expect("127.0.0.1 http allowed");
}

#[test]
fn validate_llm_endpoint_rejects_metadata_host() {
    assert!(validate_llm_endpoint("http://metadata.google.internal/computeMetadata/v1").is_err());
    assert!(
        validate_llm_endpoint("http://169.254.169.254/latest/meta-data/iam/").is_err(),
        "AWS/GCP metadata IP must be rejected"
    );
}

#[test]
fn validate_llm_endpoint_rejects_link_local_ipv4() {
    // link-local 169.254/16 (including cloud metadata segment) always rejected, both http/https.
    assert!(validate_llm_endpoint("https://169.254.10.5/v1").is_err());
    assert!(validate_llm_endpoint("http://169.254.10.5/v1").is_err());
}

#[test]
fn validate_llm_endpoint_allows_rfc1918_private() {
    // F-01 relaxation: RFC1918 private network (LAN self-hosted ASR/LLM) allows http and https.
    validate_llm_endpoint("http://10.0.0.5/v1").expect("10/8 LAN http allowed");
    validate_llm_endpoint("http://192.168.1.1/v1").expect("192.168/16 LAN http allowed");
    validate_llm_endpoint("http://172.16.0.1/v1").expect("172.16/12 LAN http allowed");
    validate_llm_endpoint("https://192.168.1.1/v1").expect("192.168/16 LAN https allowed");
}

#[test]
fn validate_llm_endpoint_rejects_cgnat() {
    // RFC6598 100.64.0.0/10 always rejected (http/https), distinguished from public 100.128/9.
    assert!(validate_llm_endpoint("https://100.64.0.1/v1").is_err());
    assert!(validate_llm_endpoint("http://100.64.0.1/v1").is_err());
    assert!(validate_llm_endpoint("https://100.127.255.254/v1").is_err());
    // 100.128.x is outside the segment, public → https required.
    validate_llm_endpoint("https://100.128.0.1/v1").expect("100.128/9 is public https");
    assert!(
        validate_llm_endpoint("http://100.128.0.1/v1").is_err(),
        "100.128/9 is public network, http should be rejected"
    );
}

#[test]
fn validate_llm_endpoint_allows_ipv6_loopback() {
    // `::1` is in the same local whitelist as localhost / 127.0.0.1, http allowed.
    validate_llm_endpoint("http://[::1]:8080/v1").expect("::1 loopback allowed");
}

#[test]
fn validate_llm_endpoint_allows_ipv6_ula() {
    // F-01 relaxation: IPv6 ULA fc00::/7 (including fd00::/8) is LAN, http and https allowed.
    validate_llm_endpoint("http://[fc00::1]/v1").expect("fc00::/7 ULA http allowed");
    validate_llm_endpoint("https://[fc00::1]/v1").expect("fc00::/7 ULA https allowed");
    validate_llm_endpoint("http://[fd12:3456::1]/v1").expect("fd00::/8 ULA http allowed");
}

#[test]
fn validate_llm_endpoint_rejects_ipv6_link_local() {
    // fe80::/10 link-local always rejected.
    assert!(validate_llm_endpoint("https://[fe80::1]/v1").is_err());
    assert!(validate_llm_endpoint("http://[fe80::1]/v1").is_err());
}

#[test]
fn validate_llm_endpoint_ipv4_mapped() {
    // ::ffff:192.168.1.1 is equivalent to RFC1918 → LAN, allowed (F-01 relaxation).
    validate_llm_endpoint("http://[::ffff:192.168.1.1]/v1")
        .expect("IPv4-mapped RFC1918 LAN http allowed");
    // ::ffff:169.254.169.254 is equivalent to cloud metadata link-local → always reject.
    assert!(
        validate_llm_endpoint("http://[::ffff:169.254.169.254]/v1").is_err(),
        "IPv4-mapped metadata/link-local must be rejected"
    );
}

#[test]
fn validate_llm_endpoint_rejects_non_https_public() {
    // Public hosts via http → rejected (only localhost / LAN allows http).
    assert!(validate_llm_endpoint("http://api.example.com/v1").is_err());
    // Public literal IP via http → rejected; https → allowed.
    assert!(validate_llm_endpoint("http://8.8.8.8/v1").is_err());
    validate_llm_endpoint("https://8.8.8.8/v1").expect("public IP https allowed");
}

// ── issue #609 M-02: F-01 bypass variant (depends on url crate WHATWG host normalization) ──

#[test]
fn validate_llm_endpoint_normalizes_obfuscated_loopback_to_local() {
    // url crate normalizes hex/dec dotted and integer forms to 127.0.0.1 = local whitelist → accepted.
    validate_llm_endpoint("http://0x7f.0.0.1/v1")
        .expect("0x7f.0.0.1 normalizes to 127.0.0.1, local whitelist");
    validate_llm_endpoint("http://2130706433/v1")
        .expect("2130706433 normalizes to 127.0.0.1, local whitelist");
}

#[test]
fn validate_llm_endpoint_userinfo_does_not_spoof_host() {
    // userinfo (user@) does not participate in host judgment: host is 169.254.169.254 (metadata) → reject,
    // userinfo will not trick the system into allowing it as a "valid user name".
    assert!(
        validate_llm_endpoint("http://user@169.254.169.254/v1").is_err(),
        "userinfo should not allow metadata host to bypass SSRF validation"
    );
    // Reverse: host takes 192.168.1.1 (LAN) → allowed (F-01 relaxation), userinfo doesn't affect judgment.
    validate_llm_endpoint("http://user@192.168.1.1/v1")
        .expect("userinfo should not affect LAN host validation");
}

#[test]
fn validate_llm_endpoint_rejects_unspecified_and_broadcast_ipv4() {
    // 0.0.0.0 unspecified → always reject (http/https).
    assert!(validate_llm_endpoint("http://0.0.0.0/v1").is_err());
    assert!(validate_llm_endpoint("https://0.0.0.0/v1").is_err());
    // 255.255.255.255 broadcast → always reject.
    assert!(validate_llm_endpoint("http://255.255.255.255/v1").is_err());
    assert!(validate_llm_endpoint("https://255.255.255.255/v1").is_err());
    // :: unspecified IPv6 → always reject.
    assert!(validate_llm_endpoint("http://[::]/v1").is_err());
}

#[tokio::test]
async fn manual_stop_during_starting_is_queued() {
    let coordinator = Coordinator::new();
    {
        let mut state = coordinator.inner.session.state.lock();
        state.phase = SessionPhase::Starting;
        state.pending_stop = false;
    }

    coordinator.stop_dictation().await.unwrap();

    let state = coordinator.inner.session.state.lock();
    assert_eq!(state.phase, SessionPhase::Starting);
    assert!(state.pending_stop);
}

#[tokio::test]
async fn stop_dictation_from_listening_without_asr_returns_idle() {
    let coordinator = Coordinator::new();
    {
        let mut state = coordinator.inner.session.state.lock();
        state.phase = SessionPhase::Listening;
        state.session_id = session_id(123);
    }

    coordinator.stop_dictation().await.unwrap();

    assert_eq!(
        coordinator.inner.session.state.lock().phase,
        SessionPhase::Idle
    );
}

#[test]
fn cancel_session_state_machine_is_table_driven() {
    let cases = [
        (SessionPhase::Idle, SessionPhase::Idle, false),
        (SessionPhase::Starting, SessionPhase::Idle, true),
        (SessionPhase::Listening, SessionPhase::Idle, true),
        (SessionPhase::Processing, SessionPhase::Processing, true),
        (SessionPhase::Inserting, SessionPhase::Inserting, false),
    ];

    for (initial, expected_phase, expected_cancelled) in cases {
        let coordinator = Coordinator::new();
        {
            let mut state = coordinator.inner.session.state.lock();
            state.phase = initial;
            state.cancelled = false;
            state.focus_target = Some(1);
        }

        coordinator.cancel_dictation();

        let state = coordinator.inner.session.state.lock();
        assert_eq!(state.phase, expected_phase, "initial={initial:?}");
        assert_eq!(state.cancelled, expected_cancelled, "initial={initial:?}");
        if matches!(initial, SessionPhase::Starting | SessionPhase::Listening) {
            assert!(state.focus_target.is_none(), "initial={initial:?}");
        }
    }
}

#[test]
fn recorder_runtime_error_aborts_active_session() {
    let coordinator = Coordinator::new();
    {
        let mut state = coordinator.inner.session.state.lock();
        state.phase = SessionPhase::Listening;
        state.cancelled = false;
    }

    let session_id = coordinator.inner.session.state.lock().session_id;
    abort_recording_with_error(
        &coordinator.inner,
        session_id,
        "录音中断: stream failed".to_string(),
    );

    let state = coordinator.inner.session.state.lock();
    assert_eq!(state.phase, SessionPhase::Idle);
    assert!(state.cancelled);
    assert!(coordinator.inner.session.recorder.lock().is_none());
    assert!(coordinator.inner.session.asr.lock().is_none());
}

#[test]
fn abort_recording_keeps_session_non_idle_until_restore_can_run() {
    let mut state = SessionState {
        phase: SessionPhase::Listening,
        cancelled: false,
        session_id: session_id(7),
        ..Default::default()
    };

    let captured_session_id = state.session_id;
    let abort = begin_recording_abort_before_restore(&mut state, captured_session_id).unwrap();

    assert_eq!(abort.session_id, session_id(7));
    assert!(state.cancelled);
    assert_eq!(state.phase, SessionPhase::Listening);

    publish_abort_idle_after_restore(&mut state, abort.session_id);

    assert_eq!(state.phase, SessionPhase::Idle);
}

#[tokio::test]
async fn pressed_edge_during_inserting_does_not_start_new_session() {
    let coordinator = Coordinator::new();
    {
        let mut state = coordinator.inner.session.state.lock();
        state.phase = SessionPhase::Inserting;
        state.session_id = session_id(41);
    }

    handle_pressed_edge(&coordinator.inner).await;

    let state = coordinator.inner.session.state.lock();
    assert_eq!(state.phase, SessionPhase::Inserting);
    assert_eq!(state.session_id, session_id(41));
}

#[tokio::test]
async fn repeated_pressed_edge_during_hold_session_does_not_restart() {
    let coordinator = Coordinator::new();
    coordinator
        .inner
        .stores
        .prefs
        .write(crate::types::UserPreferences {
            hotkey: crate::types::HotkeyBinding {
                trigger: HotkeyTrigger::RightControl,
                mode: HotkeyMode::Hold,
                keys: None,
            },
            ..Default::default()
        })
        .unwrap();
    coordinator.inner.session.state.lock().phase = SessionPhase::Listening;
    coordinator
        .inner
        .hotkeys
        .hotkey_trigger_held
        .store(true, Ordering::SeqCst);

    handle_pressed_edge(&coordinator.inner).await;

    assert_eq!(
        coordinator.inner.session.state.lock().phase,
        SessionPhase::Listening
    );
    assert!(coordinator
        .inner
        .hotkeys
        .hotkey_trigger_held
        .load(Ordering::SeqCst));
}

#[test]
fn enabling_shortcut_recording_clears_dictation_hold_latch() {
    let coordinator = Coordinator::new();
    coordinator
        .inner
        .hotkeys
        .hotkey_trigger_held
        .store(true, Ordering::SeqCst);

    coordinator.set_shortcut_recording_active(true);

    assert!(!coordinator
        .inner
        .hotkeys
        .hotkey_trigger_held
        .load(Ordering::SeqCst));
}

#[test]
#[cfg(target_os = "windows")]
fn prepared_windows_ime_slot_is_taken_only_for_matching_session() {
    let mut slots = vec![PreparedWindowsImeSessionSlot {
        session_id: session_id(2),
        prepared: PreparedWindowsImeSession::unavailable(),
    }];

    assert!(take_matching_prepared_windows_ime_session(&mut slots, session_id(1)).is_none());
    assert_eq!(
        slots.iter().map(|slot| slot.session_id).collect::<Vec<_>>(),
        vec![session_id(2)]
    );

    assert!(take_matching_prepared_windows_ime_session(&mut slots, session_id(2)).is_some());
    assert!(slots.is_empty());
}

#[test]
#[cfg(target_os = "windows")]
fn prepared_windows_ime_sessions_keep_overlapping_snapshots() {
    let mut slots = Vec::new();
    store_prepared_windows_ime_session(
        &mut slots,
        session_id(1),
        PreparedWindowsImeSession::unavailable(),
    );
    store_prepared_windows_ime_session(
        &mut slots,
        session_id(2),
        PreparedWindowsImeSession::unavailable(),
    );

    assert_eq!(
        slots.iter().map(|slot| slot.session_id).collect::<Vec<_>>(),
        vec![session_id(1), session_id(2)]
    );

    assert!(take_matching_prepared_windows_ime_session(&mut slots, session_id(1)).is_some());
    assert_eq!(
        slots.iter().map(|slot| slot.session_id).collect::<Vec<_>>(),
        vec![session_id(2)]
    );
}

#[test]
fn focus_restore_failure_uses_specific_error_code_when_insert_fails() {
    assert_eq!(
        dictation_error_code(InsertStatus::Failed, false, false, false, false),
        Some("focusRestoreFailed")
    );
}

#[test]
#[cfg(target_os = "windows")]
fn tsf_required_failure_keeps_tsf_error_when_focus_was_ready() {
    assert_eq!(
        dictation_error_code(InsertStatus::Failed, false, true, false, false),
        Some("windowsImeTsfRequired")
    );
}

#[test]
fn insert_session_conflict_takes_precedence_over_windows_tsf_failure() {
    assert_eq!(
        dictation_error_code(InsertStatus::Failed, false, true, false, true),
        Some("insertSessionUnavailable")
    );
}

#[test]
fn startup_race_check_treats_newer_session_as_stale() {
    let state = SessionState {
        phase: SessionPhase::Starting,
        cancelled: false,
        session_id: session_id(2),
        ..Default::default()
    };

    assert_eq!(
        startup_race_status(&state, session_id(1)),
        StartupRaceStatus::StaleContinuation
    );
}

#[test]
fn startup_race_check_is_table_driven_for_begin_session_edges() {
    let cases = [
        (
            SessionPhase::Starting,
            false,
            session_id(7),
            StartupRaceStatus::ActiveStarting,
        ),
        (
            SessionPhase::Starting,
            true,
            session_id(7),
            StartupRaceStatus::CancelRaced,
        ),
        (
            SessionPhase::Idle,
            false,
            session_id(7),
            StartupRaceStatus::CancelRaced,
        ),
        (
            SessionPhase::Listening,
            false,
            session_id(7),
            StartupRaceStatus::CancelRaced,
        ),
        (
            SessionPhase::Starting,
            false,
            session_id(8),
            StartupRaceStatus::StaleContinuation,
        ),
    ];

    for (phase, cancelled, actual_session_id, expected) in cases {
        let state = SessionState {
            phase,
            cancelled,
            session_id: actual_session_id,
            ..Default::default()
        };

        assert_eq!(
            startup_race_status(&state, session_id(7)),
            expected,
            "phase={phase:?} cancelled={cancelled} actual_session={actual_session_id}"
        );
    }
}

#[test]
fn begin_recording_abort_is_noop_after_prior_cancel_or_idle() {
    let cases = [
        (SessionPhase::Idle, false),
        (SessionPhase::Processing, false),
        (SessionPhase::Listening, true),
    ];

    for (phase, cancelled) in cases {
        let mut state = SessionState {
            phase,
            cancelled,
            ..Default::default()
        };

        let captured_session_id = state.session_id;
        assert!(begin_recording_abort_before_restore(&mut state, captured_session_id).is_none());
        assert_eq!(state.phase, phase);
        assert_eq!(state.cancelled, cancelled);
    }
}

#[test]
fn stale_startup_cleanup_keeps_newer_asr_resource() {
    let coordinator = Coordinator::new();
    let newer_asr = asr_provider::active_from_snapshot(
        "whisper".into(),
        &crate::persistence::CredentialsSnapshot {
            asr_api_key: Some("key".into()),
            asr_endpoint: Some("http://localhost".into()),
            asr_model: Some("model".into()),
            ..Default::default()
        },
    )
    .unwrap()
    .begin(Vec::new());
    *coordinator.inner.session.asr.lock() = Some(SessionResource::new(session_id(2), newer_asr));

    discard_startup_resources_for_session(&coordinator.inner, session_id(1));

    assert_eq!(
        coordinator
            .inner
            .session
            .asr
            .lock()
            .as_ref()
            .unwrap()
            .session_id,
        session_id(2)
    );

    discard_startup_resources_for_session(&coordinator.inner, session_id(2));

    assert!(coordinator.inner.session.asr.lock().is_none());
}

// ── apply_chinese_script_variant tests ──

#[test]
fn apply_chinese_script_variant_converts_traditional_to_simplified() {
    let result = apply_chinese_script_variant("繁體中文", Some("zh-Hans-CN"));
    assert_eq!(result, "繁体中文");
}

#[test]
fn apply_chinese_script_variant_converts_simplified_to_traditional() {
    let result = apply_chinese_script_variant("简体中文", Some("zh-Hant-TW"));
    assert_eq!(result, "簡體中文");
}

#[test]
fn apply_chinese_script_variant_noop_for_none() {
    let result = apply_chinese_script_variant("繁體中文", None);
    assert_eq!(result, "繁體中文");
}

#[test]
fn apply_chinese_script_variant_noop_for_non_chinese_variant() {
    let result = apply_chinese_script_variant("hello", Some("en-US"));
    assert_eq!(result, "hello");
}
