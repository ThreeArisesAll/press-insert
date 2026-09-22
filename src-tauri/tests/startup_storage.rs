use std::process::Command;

#[test]
fn storage_startup_failures_are_reported_without_panicking() {
    const PROBE: &str = "PRESSINSERT_STARTUP_STORAGE_PROBE";
    if let Ok(stage) = std::env::var(PROBE) {
        if stage == "logging" {
            let error = pi_lib::observability::init_logging()
                .expect_err("a file cannot be used as the log directory");
            eprintln!("logging initialization failed: {error}");
        } else {
            pi_lib::observability::init_logging().expect("isolated logging should initialize");
            let error = match pi_lib::coordinator::Coordinator::try_new() {
                Ok(_) => panic!("an obstructed style pack directory must fail initialization"),
                Err(error) => error,
            };
            assert!(format!("{error:#}").contains("initialize style pack store"));
            tracing::error!("storage initialization failed: {error:#}");
            pi_lib::observability::flush_logs();
        }
        return;
    }

    for stage in ["logging", "storage"] {
        let root = tempfile::tempdir().expect("create isolated startup directory");
        let obstacle = root.path().join(if stage == "logging" {
            "logs"
        } else {
            "style-pack-assets"
        });
        std::fs::write(&obstacle, "preserve this file").unwrap();
        let output = Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "storage_startup_failures_are_reported_without_panicking",
                "--nocapture",
            ])
            .env(PROBE, stage)
            .env("PRESSINSERT_DESKTOP_E2E", "1")
            .env("PRESSINSERT_E2E_DATA_DIR", root.path())
            .env(
                "PRESSINSERT_E2E_CREDENTIAL_NAMESPACE",
                uuid::Uuid::new_v4().to_string(),
            )
            .output()
            .expect("run isolated startup probe");
        let stderr = String::from_utf8_lossy(&output.stderr);
        assert!(output.status.success(), "startup probe failed: {stderr}");
        assert!(!stderr.contains("panicked"), "{stderr}");
        assert!(stderr.contains("initialization failed"), "{stderr}");
        assert_eq!(
            std::fs::read_to_string(&obstacle).unwrap(),
            "preserve this file"
        );
        if stage == "storage" {
            let logs = std::fs::read_dir(root.path().join("logs"))
                .unwrap()
                .map(|entry| std::fs::read_to_string(entry.unwrap().path()).unwrap())
                .collect::<String>();
            assert!(logs.contains("initialize style pack store"), "{logs}");
        }
    }
}
