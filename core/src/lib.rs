//! The part of Vision Rust that turns boxes into things, patterns and a timeline.
//!
//! It knows nothing about browsers or models: numbers go in, numbers and a JSON report come out.
//! That is why `cargo test` covers it completely, without a graphics card or a video.

pub mod assign;
pub mod covered;
pub mod cuts;
pub mod detr;
pub mod engine;
pub mod geometry;
pub mod history;
pub mod motion;
pub mod patterns;
pub mod tracker;

mod wasm;
