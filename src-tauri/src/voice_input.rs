use crate::error::PressInsertError;

/// Shown wherever voice input is surfaced while the feature is closed.
pub const UNAVAILABLE_MESSAGE: &str = "开发中";

pub fn is_available() -> bool {
    false
}

pub fn unavailable_error() -> PressInsertError {
    PressInsertError::Validation {
        message: UNAVAILABLE_MESSAGE.to_string(),
    }
}

pub fn ensure_available() -> Result<(), PressInsertError> {
    if is_available() {
        Ok(())
    } else {
        Err(unavailable_error())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn voice_input_stays_unavailable() {
        assert!(!is_available());
        let error = ensure_available().expect_err("voice input is unavailable");
        assert_eq!(
            error.to_string(),
            format!("Validation error: {UNAVAILABLE_MESSAGE}")
        );
    }
}
