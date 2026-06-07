//! Content repository — public re-export entry point.
//!
//! This module re-exports all content-related database operations from four
//! focused sub-modules:
//!
//! - [`queries`] — read-only query functions
//! - [`mutations`] — create / update / delete operations
//! - [`media`] — media file path management (validation, relocation, cleanup)
//! - [`content_move`] — cross-library move and thumbnail update logic

/// Column list for SELECT queries on the `contents` table.
///
/// Every query that reads a full `Content` row must use this constant instead
/// of repeating the column list, so that schema changes only need to update
/// one place.
pub(super) const CONTENT_SELECT_COLUMNS: &str = "id, rapid_id, library_id, content_type, text_value, image_path, video_path, audio_path, note_text, tags, is_starred, position, created_at, updated_at, url_value, thumbnail_path";

mod queries;
mod mutations;
mod media;
mod content_move;

pub use queries::*;
pub use mutations::*;
pub use media::*;
pub use content_move::*;
