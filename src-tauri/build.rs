fn main() {
    // Use CARGO_CFG_TARGET_OS (not #[cfg]) because build scripts are compiled
    // for the HOST platform — #[cfg(target_os = ...)] in build.rs reflects the
    // host, not the cross-compile target.
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();

    if target_os == "windows" {
        link_windows_common_controls_v6_manifest_dependency();
    }

    if target_os == "macos" {
        compile_storekit_bridge();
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

fn compile_storekit_bridge() {
    let manifest_dir = std::path::PathBuf::from(
        std::env::var_os("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR must be set"),
    );
    let swift_source = manifest_dir
        .join("src")
        .join("storekit")
        .join("bridge.swift");
    let out_dir = std::path::PathBuf::from(
        std::env::var_os("OUT_DIR").expect("OUT_DIR must be set by Cargo"),
    );

    let arch = std::env::var("CARGO_CFG_TARGET_ARCH").unwrap_or_else(|_| "aarch64".to_string());
    let target_triple = match arch.as_str() {
        "aarch64" => "arm64-apple-macos12",
        "x86_64" => "x86_64-apple-macos12",
        other => panic!("Unsupported macOS arch: {other}"),
    };

    // swiftc -emit-library -static archives into a .a itself; no manual
    // swiftc -c + ar two-step, and no dead .swiftmodule nobody reads.
    let static_lib = out_dir.join("libstorekit_bridge.a");
    let swiftc_status = std::process::Command::new("swiftc")
        .args([
            "-emit-library",
            "-static",
            swift_source.to_str().expect("path is valid utf-8"),
            "-target",
            target_triple,
            "-module-name",
            "storekit_bridge",
            "-o",
            static_lib.to_str().expect("path is valid utf-8"),
        ])
        .status()
        .expect("swiftc failed to execute — is Xcode installed?");

    if !swiftc_status.success() {
        panic!("swiftc compilation failed");
    }

    println!("cargo:rustc-link-search=native={}", out_dir.display());
    println!("cargo:rustc-link-lib=static=storekit_bridge");
    println!("cargo:rustc-link-lib=framework=StoreKit");
    println!("cargo:rustc-link-arg=-mmacosx-version-min=12.0");

    // Add Swift toolchain library path so the linker can find
    // swiftCompatibility56 and swiftCompatibilityPacks back-deployment libs.
    let swift_lib_dir = std::process::Command::new("xcrun")
        .args(["--toolchain", "default", "--find", "swiftc"])
        .output()
        .expect("xcrun failed to execute");
    if swift_lib_dir.status.success() {
        let swiftc_path = String::from_utf8_lossy(&swift_lib_dir.stdout);
        // swiftc is at <toolchain>/usr/bin/swiftc — navigate up to usr/lib/swift/macosx
        let toolchain_usr = std::path::Path::new(swiftc_path.trim())
            .parent() // bin
            .and_then(|p| p.parent()) // usr
            .map(|p| p.join("lib").join("swift").join("macosx"));
        if let Some(dir) = toolchain_usr {
            if dir.exists() {
                println!("cargo:rustc-link-search=native={}", dir.display());
            }
        }
    }

    println!("cargo:rerun-if-changed={}", swift_source.display());
}
