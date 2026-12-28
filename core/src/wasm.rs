//! The door to JavaScript: plain functions and two shared buffers, so no glue code is generated.
//!
//! JavaScript asks for room in a buffer, writes into it and then calls the function that reads it.
//! `src/lib/core/core.ts` is the only caller. Any call may move the memory, so the caller looks up
//! its views again each time.

use crate::{
    detr,
    engine::{Engine, Source},
    geometry::Rect,
    tracker::{Detection, Sighting},
};

/// Numbers per box going in: x, y, width, height, score, name.
const BOX_IN: usize = 6;
/// Boxes less sure than this are never useful, not even to continue a thing.
const LEAST_SCORE: f32 = 0.2;

#[derive(Default)]
pub struct Session {
    engine: Engine,
    numbers: Vec<f32>,
    text: Vec<u8>,
    shown: Vec<f32>,
}

#[unsafe(no_mangle)]
pub extern "C" fn session_new() -> *mut Session {
    Box::into_raw(Box::default())
}

/// # Safety
/// `session` comes from `session_new` and is not used afterwards.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn session_free(session: *mut Session) {
    drop(unsafe { Box::from_raw(session) });
}

/// Makes room for `length` numbers and returns where to write them.
///
/// # Safety
/// `session` comes from `session_new`. The same holds for every function below.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn numbers(session: *mut Session, length: usize) -> *mut f32 {
    let session = unsafe { &mut *session };
    session.numbers.clear();
    session.numbers.resize(length, 0.0);
    session.numbers.as_mut_ptr()
}

/// Makes room for `length` bytes of text and returns where to write them.
///
/// # Safety
/// See `numbers`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn text(session: *mut Session, length: usize) -> *mut u8 {
    let session = unsafe { &mut *session };
    session.text.clear();
    session.text.resize(length, 0);
    session.text.as_mut_ptr()
}

/// Announces a frame. The numbers hold its colour grid. Returns 1 for a jump plus 2 for a cut.
///
/// # Safety
/// See `numbers`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn arrive(session: *mut Session, time: f64, aspect: f32) -> u32 {
    let session = unsafe { &mut *session };
    let arrival = session.engine.arrive(&session.numbers, time, aspect);
    u32::from(arrival.jumped) + 2 * u32::from(arrival.cut)
}

/// Takes boxes from the numbers, `BOX_IN` numbers each.
///
/// # Safety
/// See `numbers`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn see(session: *mut Session, source: u32, time: f64) {
    let session = unsafe { &mut *session };
    let Ok(source) = Source::try_from(source) else { return };
    let found: Vec<Detection> = session
        .numbers
        .as_chunks::<BOX_IN>()
        .0
        .iter()
        .map(|&[x, y, w, h, score, label]| Detection { rect: Rect::new(x, y, w, h), score, label: label as u16 })
        .collect();
    session.engine.see(source, &found, time);
}

/// Takes the raw answer of a DETR model from the numbers: first the scores of all guesses, then
/// their boxes.
///
/// # Safety
/// See `numbers`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn see_detr(session: *mut Session, guesses: usize, names: usize, time: f64) {
    let session = unsafe { &mut *session };
    let Some((scores, boxes)) = session.numbers.split_at_checked(guesses * names) else { return };
    let found = detr::read(scores, boxes, names, LEAST_SCORE);
    session.engine.see(Source::Live, &found, time);
}

/// Updates the screen and returns how many things are on it. `shown` points at eight numbers for
/// each: number, name, x, y, width, height, score, source.
///
/// # Safety
/// See `numbers`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn show(session: *mut Session, time: f64) -> usize {
    let Session { engine, shown, .. } = unsafe { &mut *session };
    lay_out(shown, engine.show(time))
}

/// Like `show`, but only looks: nothing is logged and no pattern is checked.
///
/// # Safety
/// See `numbers`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn peek(session: *mut Session, time: f64) -> usize {
    let Session { engine, shown, .. } = unsafe { &mut *session };
    lay_out(shown, engine.peek(time))
}

fn lay_out(shown: &mut Vec<f32>, things: &[(Source, Sighting)]) -> usize {
    shown.clear();
    for (source, thing) in things {
        let r = &thing.rect;
        shown.extend([thing.id as f32, f32::from(thing.label), r.x, r.y, r.w, r.h, thing.score, *source as u32 as f32]);
    }
    things.len()
}

/// # Safety
/// See `numbers`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn shown(session: *const Session) -> *const f32 {
    unsafe { (*session).shown.as_ptr() }
}

/// Reads the list of patterns from the text. Returns 0, or the length of an error message that
/// now stands in the text.
///
/// # Safety
/// See `numbers`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn set_patterns(session: *mut Session) -> usize {
    let session = unsafe { &mut *session };
    match serde_json::from_slice(&session.text) {
        Ok(patterns) => {
            session.engine.set_patterns(patterns);
            0
        }
        Err(error) => {
            session.text = error.to_string().into_bytes();
            session.text.len()
        }
    }
}

/// Writes the report into the text and returns its length.
///
/// # Safety
/// See `numbers`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn report(session: *mut Session) -> usize {
    let session = unsafe { &mut *session };
    session.text = session.engine.report().into_bytes();
    session.text.len()
}

/// Writes the path of everything between two times into the numbers and returns how many there are.
///
/// # Safety
/// See `numbers`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn threads(session: *mut Session, from: f64, to: f64) -> usize {
    let Session { engine, numbers, .. } = unsafe { &mut *session };
    engine.threads(from, to, numbers);
    numbers.len()
}

/// Writes what happened between two times into the numbers, three for each mark on a timeline of
/// `columns` pixels, and returns how many there are.
///
/// # Safety
/// See `numbers`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn marks(session: *mut Session, from: f64, to: f64, columns: u32) -> usize {
    let Session { engine, numbers, .. } = unsafe { &mut *session };
    engine.marks(from, to, columns, numbers);
    numbers.len()
}

/// Where the numbers of the last `threads` or `marks` stand.
///
/// # Safety
/// See `numbers`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn numbers_at(session: *const Session) -> *const f32 {
    unsafe { (*session).numbers.as_ptr() }
}

/// Where the text of the last `report` or failed `set_patterns` stands.
///
/// # Safety
/// See `numbers`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn text_at(session: *const Session) -> *const u8 {
    unsafe { (*session).text.as_ptr() }
}

/// # Safety
/// See `numbers`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn revision(session: *const Session) -> u32 {
    unsafe { (*session).engine.revision() }
}

/// # Safety
/// See `numbers`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn reset(session: *mut Session) {
    unsafe { (*session).engine.reset() };
}

#[cfg(test)]
mod tests {
    use std::slice;

    use super::*;

    unsafe fn write(session: *mut Session, values: &[f32]) {
        let at = unsafe { numbers(session, values.len()) };
        unsafe { slice::from_raw_parts_mut(at, values.len()) }.copy_from_slice(values);
    }

    #[test]
    fn a_whole_visit_through_the_door() {
        unsafe {
            let session = session_new();
            let json = br#"[{"id":4,"kind":"stays","seconds":0.5}]"#;
            slice::from_raw_parts_mut(text(session, json.len()), json.len()).copy_from_slice(json);
            assert_eq!(set_patterns(session), 0);

            let mut count = 0;
            for i in 0..30 {
                let time = f64::from(i) / 30.0;
                write(session, &[]);
                assert_eq!(arrive(session, time, 1.78), 0);
                // One guess with four names; the third is the sure one.
                write(session, &[-4.0, -4.0, 3.0, -4.0, 0.5, 0.5, 0.2, 0.2]);
                see_detr(session, 1, 4, time);
                count = show(session, time);
            }
            assert_eq!(count, 1);
            let thing = slice::from_raw_parts(shown(session), 8);
            assert_eq!((thing[0], thing[1], thing[7]), (1.0, 2.0, 0.0));

            let length = report(session);
            let json = String::from_utf8(slice::from_raw_parts(text_at(session), length).to_vec()).expect("text");
            assert!(json.contains(r#""pattern":4"#), "{json}");
            let paths = slice::from_raw_parts(numbers_at(session), threads(session, 0.0, 1.0)).to_vec();
            assert_eq!((paths[0], paths[1]), (1.0, 2.0));
            let happened = slice::from_raw_parts(numbers_at(session), marks(session, 0.0, 1.0, 50)).to_vec();
            assert_eq!((happened.len(), happened[0]), (3, 4.0));
            assert!(revision(session) > 0);
            reset(session);
            assert_eq!(show(session, 0.0), 0);
            session_free(session);
        }
    }

    #[test]
    fn a_bad_pattern_explains_itself() {
        unsafe {
            let session = session_new();
            let json = br#"[{"id":4,"kind":"flies"}]"#;
            slice::from_raw_parts_mut(text(session, json.len()), json.len()).copy_from_slice(json);
            let length = set_patterns(session);
            let message = String::from_utf8_lossy(slice::from_raw_parts(text_at(session), length)).into_owned();
            assert!(message.contains("flies"), "{message}");
            session_free(session);
        }
    }

    #[test]
    fn nonsense_from_outside_is_ignored() {
        unsafe {
            let session = session_new();
            write(session, &[0.1; 5]);
            see(session, 9, 0.0);
            see(session, 0, 0.0);
            see_detr(session, 100, 100, 0.0);
            assert_eq!(show(session, 0.0), 0);
            session_free(session);
        }
    }
}
