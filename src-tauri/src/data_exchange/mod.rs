mod constants;
mod types;
mod helpers;
mod commands;

mod events;
mod db;
mod import;
mod zip;
mod export;

#[cfg(test)]
mod tests;

// Test-only re-exports: items referenced by the tests module via super::*
#[cfg(test)]
use self::db::*;
#[cfg(test)]
use import::*;
#[cfg(test)]
use export::*;
#[cfg(test)]
use self::zip::*;

// Re-export public types for external consumers (crate::data_exchange::*)
pub use commands::*;
pub use types::{
    DataTransferProgressEvent,
    ExportCustomLibrariesJsonInput,
    ExportCustomLibrariesJsonResult,
    ExportCustomLibrariesToFileInput,
    ExportCustomLibrariesToFileResult,
    DetectImportJsonFormatInput,
    DetectImportJsonFormatResult,
    ImportCustomLibrariesJsonInput,
    ImportCustomLibrariesJsonResult,
    ImportMode,
};

// Bring internal items into this module's namespace so sub-modules and tests
// can access them via super::*
use constants::*;
use types::*;
use helpers::*;
