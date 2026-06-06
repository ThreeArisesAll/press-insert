//! Content repository — public re-export entry point.
//!
//! This module re-exports all content-related database operations from four
//! focused sub-modules:
//!
//! - [`queries`] — read-only query functions
//! - [`mutations`] — create / update / delete operations
//! - [`media`] — media file path management (validation, relocation, cleanup)
//! - [`content_move`] — cross-library move and thumbnail update logic

mod queries;
mod mutations;
mod media;
mod content_move;

pub use queries::*;
pub use mutations::*;
pub use media::*;
pub use content_move::*;
