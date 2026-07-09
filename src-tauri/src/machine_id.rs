use sha2::{Digest, Sha256};
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::process::Command;
#[cfg(target_os = "windows")]
use windows::Win32::System::Threading::CREATE_NO_WINDOW;

/// Machine ID error types
#[derive(Debug, thiserror::Error)]
pub enum MachineIdError {
    #[error("IO error: {0}")]
    IoError(#[from] std::io::Error),
    #[error("Unsupported platform")]
    UnsupportedPlatform,
    #[error("No stable machine identifiers available")]
    NoIdentifiers,
}

/// Result type for machine ID operations
pub type Result<T> = std::result::Result<T, MachineIdError>;

#[cfg(target_os = "windows")]
fn build_system_command(program: &str) -> Command {
    let mut command = Command::new(program);
    command.creation_flags(CREATE_NO_WINDOW.0);
    command
}

#[cfg(not(target_os = "windows"))]
fn build_system_command(program: &str) -> Command {
    Command::new(program)
}

fn run_and_extract(
    program: &str,
    args: &[&str],
    find: impl Fn(&str) -> Option<String>,
) -> Result<String> {
    let output = build_system_command(program).args(args).output()?;
    if output.status.success() {
        let result = String::from_utf8_lossy(&output.stdout);
        for line in result.lines() {
            if let Some(value) = find(line) {
                return Ok(value);
            }
        }
    }
    // ponytail: command ran but no identifier matched (or exited non-zero).
    // The platform IS supported — we just couldn't extract a value.
    Err(MachineIdError::NoIdentifiers)
}

/// Combine the first available identifiers (skipping errors/empties) into one
/// stable machine code, joined by `-`.
fn combine_identifiers(candidates: Vec<Result<String>>) -> Result<String> {
    let parts: Vec<String> = candidates
        .into_iter()
        .filter_map(|r| r.ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    if parts.is_empty() {
        return Err(MachineIdError::NoIdentifiers);
    }
    Ok(parts.join("-"))
}

#[cfg(target_os = "windows")]
fn get_cpu_id() -> Result<String> {
    let result = run_and_extract("wmic", &["cpu", "get", "ProcessorId", "/value"], |line| {
        line.starts_with("ProcessorId=")
            .then(|| line.trim_start_matches("ProcessorId=").trim().to_string())
    });
    if result.is_ok() {
        return result;
    }
    // wmic deprecated on some Windows SKUs; fallback to registry
    run_and_extract(
        "reg",
        &[
            "query",
            r"HARDWARE\DESCRIPTION\System\CentralProcessor\0",
            "/v",
            "Identifier",
        ],
        |line| {
            line.contains("Identifier")
                .then(|| line.replace(|c: char| !c.is_alphanumeric(), ""))
        },
    )
}

#[cfg(target_os = "windows")]
fn get_machine_guid() -> Result<String> {
    run_and_extract(
        "reg",
        &[
            "query",
            r"SOFTWARE\Microsoft\Cryptography",
            "/v",
            "MachineGuid",
        ],
        |line| {
            if line.contains("MachineGuid") {
                line.split("REG_SZ").nth(1).map(|g| g.trim().to_string())
            } else {
                None
            }
        },
    )
}

#[cfg(target_os = "macos")]
fn get_hardware_uuid() -> Result<String> {
    run_and_extract("ioreg", &["-rd1", "-c", "IOPlatformExpertDevice"], |line| {
        if line.contains("\"IOPlatformUUID\"") {
            line.split('"').nth(3).map(String::from)
        } else {
            None
        }
    })
}

#[cfg(target_os = "macos")]
fn get_serial_number() -> Result<String> {
    let result = run_and_extract("ioreg", &["-rd1", "-c", "IOPlatformExpertDevice"], |line| {
        if line.contains("IOPlatformSerialNumber") {
            line.split('"').nth(3).map(String::from)
        } else {
            None
        }
    });
    if result.is_ok() {
        return result;
    }
    // system_profiler fallback for macOS VM guests without IOPlatformSerialNumber
    run_and_extract("system_profiler", &["SPHardwareDataType"], |line| {
        if line.contains("Serial Number") {
            line.split(':').nth(1).map(|s| s.trim().to_string())
        } else {
            None
        }
    })
}

#[cfg(target_os = "macos")]
fn get_cpu_id() -> Result<String> {
    run_and_extract("sysctl", &["-n", "machdep.cpu.brand_string"], |line| {
        let id = line.trim().to_string();
        (!id.is_empty()).then(|| id)
    })
}

#[cfg(target_os = "windows")]
fn get_platform_machine_code() -> Result<String> {
    combine_identifiers(vec![get_machine_guid(), get_cpu_id()])
}

#[cfg(target_os = "macos")]
fn get_platform_machine_code() -> Result<String> {
    combine_identifiers(vec![get_hardware_uuid(), get_serial_number(), get_cpu_id()])
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn get_platform_machine_code() -> Result<String> {
    Err(MachineIdError::UnsupportedPlatform)
}

pub fn get_machine_code() -> Result<String> {
    let combined = get_platform_machine_code()?;
    let mut hasher = Sha256::new();
    hasher.update(combined.as_bytes());
    let result = hasher.finalize();
    Ok(format!("{:x}", result)[..32].to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn combine_identifiers_all_empty_or_err_returns_no_identifiers() {
        assert!(matches!(
            combine_identifiers(vec![
                Err(MachineIdError::UnsupportedPlatform),
                Ok("   ".to_string()),
            ]),
            Err(MachineIdError::NoIdentifiers)
        ));
    }

    #[test]
    fn combine_identifiers_joins_ok_values_skipping_err_and_empty() {
        let code = combine_identifiers(vec![
            Ok("uuid-1".to_string()),
            Err(MachineIdError::UnsupportedPlatform),
            Ok("  ".to_string()),
            Ok(" serial-2 ".to_string()),
        ])
        .unwrap();
        assert_eq!(code, "uuid-1-serial-2");
    }
}
