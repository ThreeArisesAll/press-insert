use sha2::{Digest, Sha256};
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;
use std::process::Command;
#[cfg(target_os = "windows")]
use windows::Win32::System::Threading::CREATE_NO_WINDOW;

/// Machine ID error types
#[derive(Debug)]
pub enum MachineIdError {
    IoError(std::io::Error),
    UnsupportedPlatform,
}

impl std::fmt::Display for MachineIdError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            MachineIdError::IoError(e) => write!(f, "IO error: {}", e),
            MachineIdError::UnsupportedPlatform => write!(f, "Unsupported platform"),
        }
    }
}

impl From<std::io::Error> for MachineIdError {
    fn from(error: std::io::Error) -> Self {
        MachineIdError::IoError(error)
    }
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
    Err(MachineIdError::UnsupportedPlatform)
}

fn normalize_identifier(raw: &str) -> Option<String> {
    let normalized = raw.trim().to_string();
    if normalized.is_empty() {
        None
    } else {
        Some(normalized)
    }
}

fn collect_identifier(parts: &mut Vec<String>, candidate: Result<String>) {
    if let Ok(value) = candidate {
        if let Some(normalized) = normalize_identifier(&value) {
            parts.push(normalized);
        }
    }
}

fn build_machine_code_from_parts(parts: Vec<String>) -> Result<String> {
    if parts.is_empty() {
        return Err(MachineIdError::IoError(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            "No stable machine identifiers available",
        )));
    }

    Ok(parts.join("-"))
}

#[cfg(target_os = "windows")]
pub fn get_cpu_id() -> Result<String> {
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
pub fn get_machine_guid() -> Result<String> {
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
pub fn get_hardware_uuid() -> Result<String> {
    run_and_extract("ioreg", &["-rd1", "-c", "IOPlatformExpertDevice"], |line| {
        if line.contains("\"IOPlatformUUID\"") {
            line.split('"').nth(3).map(String::from)
        } else {
            None
        }
    })
}

#[cfg(target_os = "macos")]
pub fn get_serial_number() -> Result<String> {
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
    let mut parts = Vec::new();
    collect_identifier(&mut parts, get_machine_guid());
    collect_identifier(&mut parts, get_cpu_id());
    build_machine_code_from_parts(parts)
}

#[cfg(target_os = "macos")]
fn get_platform_machine_code() -> Result<String> {
    let mut parts = Vec::new();
    collect_identifier(&mut parts, get_hardware_uuid());
    collect_identifier(&mut parts, get_serial_number());
    collect_identifier(&mut parts, get_cpu_id());
    build_machine_code_from_parts(parts)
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

/// Tauri command to get the machine code
#[tauri::command]
pub async fn get_machine_code_command() -> std::result::Result<String, String> {
    get_machine_code().map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_identifier_normal_string() {
        assert_eq!(normalize_identifier("abc123"), Some("abc123".to_string()));
    }

    #[test]
    fn normalize_identifier_trims_whitespace() {
        assert_eq!(normalize_identifier("  hello  "), Some("hello".to_string()));
    }

    #[test]
    fn normalize_identifier_empty_string() {
        assert_eq!(normalize_identifier(""), None);
    }

    #[test]
    fn normalize_identifier_whitespace_only() {
        assert_eq!(normalize_identifier("   "), None);
    }

    #[test]
    fn collect_identifier_ok_value_gets_added() {
        let mut parts = Vec::new();
        collect_identifier(&mut parts, Ok("uuid-123".to_string()));
        assert_eq!(parts, vec!["uuid-123"]);
    }

    #[test]
    fn collect_identifier_err_value_gets_skipped() {
        let mut parts = Vec::new();
        collect_identifier(&mut parts, Err(MachineIdError::UnsupportedPlatform));
        assert!(parts.is_empty());
    }

    #[test]
    fn collect_identifier_ok_but_empty_after_normalize_gets_skipped() {
        let mut parts = Vec::new();
        collect_identifier(&mut parts, Ok("   ".to_string()));
        assert!(parts.is_empty());
    }

    #[test]
    fn build_machine_code_from_parts_single_part() {
        assert_eq!(
            build_machine_code_from_parts(vec!["abc".to_string()]).unwrap(),
            "abc"
        );
    }

    #[test]
    fn build_machine_code_from_parts_multiple_parts_joined() {
        assert_eq!(
            build_machine_code_from_parts(vec![
                "abc".to_string(),
                "def".to_string(),
                "ghi".to_string()
            ])
            .unwrap(),
            "abc-def-ghi"
        );
    }

    #[test]
    fn build_machine_code_from_parts_empty_returns_not_found() {
        let result = build_machine_code_from_parts(Vec::new());
        assert!(result.is_err());
        match result {
            Err(MachineIdError::IoError(e)) => {
                assert_eq!(e.kind(), std::io::ErrorKind::NotFound);
            }
            _ => panic!("Expected IoError with NotFound kind"),
        }
    }
}
