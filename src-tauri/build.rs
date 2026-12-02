fn main() {
    // Use CARGO_CFG_TARGET_OS (not #[cfg]) because build scripts are compiled
    // for the HOST platform — #[cfg(target_os = ...)] in build.rs reflects the
    // host, not the cross-compile target.
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();

    if target_os == "windows" {
        link_windows_common_controls_v6_manifest_dependency();
    }

    tauri_build::build();
}

fn link_windows_common_controls_v6_manifest_dependency() {
    let mut source_path = std::path::PathBuf::from(
        std::env::var_os("OUT_DIR").expect("OUT_DIR must be set by Cargo"),
    );
    source_path.push("common-controls-v6-manifest-dependency.c");
    std::fs::write(
        &source_path,
        r#"#pragma comment(linker, "/manifestdependency:\"type='win32' name='Microsoft.Windows.Common-Controls' version='6.0.0.0' processorArchitecture='*' publicKeyToken='6595b64144ccf1df' language='*'\"")
int pressinsert_common_controls_v6_manifest_dependency_anchor = 0;
"#,
    )
    .expect("write common controls manifest dependency source");
    cc::Build::new()
        .file(&source_path)
        .compile("pressinsert_common_controls_v6_manifest_dependency");
    println!(
        "cargo:rustc-link-arg-bin=press-insert=/INCLUDE:pressinsert_common_controls_v6_manifest_dependency_anchor"
    );
}

