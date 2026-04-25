// Machine ID Module for Press Insert
// Generates unique machine identifiers for license binding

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

fn normalize_identifier(raw: String) -> Option<String> {
    let normalized = raw.trim().to_string();
    if normalized.is_empty() {
        None
    } else {
        Some(normalized)
    }
}

fn collect_identifier(parts: &mut Vec<String>, candidate: Result<String>) {
    if let Ok(value) = candidate {
        if let Some(normalized) = normalize_identifier(value) {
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

/// Get CPU ID on Windows using wmic
#[cfg(target_os = "windows")]
pub fn get_cpu_id() -> Result<String> {
    let output = build_system_command("wmic")
        .args(["cpu", "get", "ProcessorId", "/value"])
        .output()?;

    if output.status.success() {
        let result = String::from_utf8_lossy(&output.stdout);
        if let Some(line) = result.lines().find(|l| l.starts_with("ProcessorId=")) {
            let id = line.trim_start_matches("ProcessorId=").trim();
            return Ok(id.to_string());
        }
    }

    // Fallback: Get CPU info from registry
    let output = build_system_command("reg")
        .args([
            "query",
            r"HARDWARE\DESCRIPTION\System\CentralProcessor\0",
            "/v",
            "Identifier",
        ])
        .output()?;

    if output.status.success() {
        let result = String::from_utf8_lossy(&output.stdout);
        if let Some(line) = result.lines().find(|l| l.contains("Identifier")) {
            return Ok(line.replace(|c: char| !c.is_alphanumeric(), ""));
        }
    }

    Err(MachineIdError::UnsupportedPlatform)
}

/// Get MachineGuid on Windows
#[cfg(target_os = "windows")]
pub fn get_machine_guid() -> Result<String> {
    let output = build_system_command("reg")
        .args([
            "query",
            r"SOFTWARE\Microsoft\Cryptography",
            "/v",
            "MachineGuid",
        ])
        .output()?;

    if output.status.success() {
        let result = String::from_utf8_lossy(&output.stdout);
        if let Some(line) = result.lines().find(|l| l.contains("MachineGuid")) {
            if let Some(guid) = line.split("REG_SZ").nth(1) {
                return Ok(guid.trim().to_string());
            }
        }
    }

    Err(MachineIdError::UnsupportedPlatform)
}

/// Get hardware UUID on macOS
#[cfg(target_os = "macos")]
pub fn get_hardware_uuid() -> Result<String> {
    let output = Command::new("ioreg")
        .args(&["-rd1", "-c", "IOPlatformExpertDevice"])
        .output()?;

    if output.status.success() {
        let result = String::from_utf8_lossy(&output.stdout);
        for line in result.lines() {
            if line.contains("\"IOPlatformUUID\"") {
                if let Some(uuid) = line.split("\"").nth(3) {
                    return Ok(uuid.to_string());
                }
            }
        }
    }

    Err(MachineIdError::UnsupportedPlatform)
}

/// Get serial number on macOS
#[cfg(target_os = "macos")]
pub fn get_serial_number() -> Result<String> {
    let output = Command::new("ioreg").args(&["-l"]).output()?;

    if output.status.success() {
        let result = String::from_utf8_lossy(&output.stdout);
        for line in result.lines() {
            if line.contains("IOPlatformSerialNumber") {
                if let Some(serial) = line.split("\"").nth(3) {
                    return Ok(serial.to_string());
                }
            }
        }
    }

    // Fallback to system_profiler
    let output = Command::new("system_profiler")
        .args(&["SPHardwareDataType"])
        .output()?;

    if output.status.success() {
        let result = String::from_utf8_lossy(&output.stdout);
        for line in result.lines() {
            if line.contains("Serial Number") {
                if let Some(serial) = line.split(':').nth(1) {
                    return Ok(serial.trim().to_string());
                }
            }
        }
    }

    Err(MachineIdError::UnsupportedPlatform)
}

/// Get CPU ID on macOS
#[cfg(target_os = "macos")]
fn get_cpu_id() -> Result<String> {
    let output = Command::new("sysctl")
        .args(&["-n", "machdep.cpu.brand_string"])
        .output()?;

    if output.status.success() {
        let result = String::from_utf8_lossy(&output.stdout);
        return Ok(result.trim().replace(|c: char| c.is_whitespace(), ""));
    }

    Err(MachineIdError::UnsupportedPlatform)
}

/// Platform-specific machine code generation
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

/// Generate a machine code for the current system
/// This creates a unique identifier based on platform-specific hardware info
pub fn get_machine_code() -> Result<String> {
    let combined = get_platform_machine_code()?;

    // Hash the combined string to create a consistent machine code
    let mut hasher = Sha256::new();
    hasher.update(combined.as_bytes());
    let result = hasher.finalize();

    // Convert to hex string and take first 32 characters
    Ok(format!("{:x}", result)[..32].to_string())
}

/// Get a display-friendly version of the machine code
/// Shows first 8 characters, then masked
#[allow(dead_code)]
pub fn get_machine_code_display() -> Result<String> {
    let code = get_machine_code()?;
    Ok(format!("{}-****-****-****-************", &code[..8]))
}

// ============================================================================
// Tauri Commands
// ============================================================================

/// Tauri command to get the machine code
#[tauri::command]
pub async fn get_machine_code_command() -> std::result::Result<String, String> {
    get_machine_code().map_err(|e| e.to_string())
}
