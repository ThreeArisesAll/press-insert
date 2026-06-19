mod commands;
mod constants;
mod helpers;
mod types;

mod db;
mod events;
mod export;
mod import;
mod zip;

#[cfg(test)]
mod tests;

// Test-only re-exports: items referenced by the tests module via super::*
#[cfg(test)]
use self::zip::*;
#[cfg(test)]
use export::*;
#[cfg(test)]
use import::*;

// Re-export public types for external consumers (crate::data_exchange::*)
pub use commands::*;
pub use types::{
    DataTransferProgressEvent, DetectImportJsonFormatInput, DetectImportJsonFormatResult,
    ExportCustomLibrariesJsonInput, ExportCustomLibrariesJsonResult,
    ExportCustomLibrariesToFileInput, ExportCustomLibrariesToFileResult,
    ImportCustomLibrariesJsonInput, ImportCustomLibrariesJsonResult, ImportMode,
};

// Bring internal items into this module's namespace so sub-modules and tests
// can access them via super::*
use constants::*;
use helpers::*;
use types::*;
