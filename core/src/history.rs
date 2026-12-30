//! What was on screen and when: names, positions and times. Never pictures.
//!
//! The log is made of runs, each an unbroken stretch of video. A stretch that was already watched
//! is not logged a second time, so watching a scene again cannot count its cars twice.

use std::collections::BTreeMap;

use crate::{
    geometry::Rect,
    patterns::{Moment, Pattern, Runner, Thing},
};

/// Seconds between two logged moments. More would only repeat the same positions.
const RHYTHM: f64 = 1.0 / 15.0;
/// Someone who jumps back and watches on past the end of a stretch continues it, when no more seconds
/// than this are missing. Slow computers look a few times a second.
const SEAM: f64 = 0.5;
/// A kind of thing gets its row on the timeline after it was seen for this many seconds in total.
const LEAST_SEEN: f32 = 0.5;

/// A logged thing. Positions are kept in 16 bits each, finer than a pixel of a 4K picture.
#[derive(Clone, Copy, Debug)]
struct Entry {
    id: u32,
    label: u16,
    guessed: bool,
    place: [u16; 4],
}

impl Entry {
    fn pack(thing: &Thing) -> Self {
        let small = |v: f32| (((v + 0.5) / 2.0).clamp(0.0, 1.0) * 65_535.0).round() as u16;
        let r = &thing.rect;
        Self { id: thing.id, label: thing.label, guessed: thing.guessed, place: [small(r.x), small(r.y), small(r.w), small(r.h)] }
    }

    fn unpack(self) -> Thing {
        let [x, y, w, h] = self.place.map(|v| f32::from(v) / 65_535.0 * 2.0 - 0.5);
        Thing { id: self.id, label: self.label, rect: Rect::new(x, y, w, h), guessed: self.guessed }
    }
}

/// How far a thread may stray from the true path, as a share of the picture's width.
const THREAD_ERROR: f32 = 0.006;

/// Where one thing was from left to right over time, kept as few straight pieces.
///
/// A new piece starts only when no single line from the last corner fits everything seen since.
#[derive(Clone, Debug)]
struct Thread {
    label: u16,
    corners: Vec<(f32, f32)>,
    latest: (f32, f32),
    /// Slopes that still fit every point since the last corner.
    slopes: (f32, f32),
}

const ANY_SLOPE: (f32, f32) = (f32::NEG_INFINITY, f32::INFINITY);

impl Thread {
    fn new(label: u16, time: f32, x: f32) -> Self {
        Self { label, corners: vec![(time, x)], latest: (time, x), slopes: ANY_SLOPE }
    }

    fn extend(&mut self, label: u16, time: f32, x: f32) {
        self.label = label;
        let mut allowed = self.narrowed(time, x);
        if allowed.0 > allowed.1 {
            self.corners.push(self.latest);
            self.slopes = ANY_SLOPE;
            allowed = self.narrowed(time, x);
        }
        self.slopes = allowed;
        self.latest = (time, x);
    }

    fn narrowed(&self, time: f32, x: f32) -> (f32, f32) {
        let (from, start) = self.corners[self.corners.len() - 1];
        let passed = (time - from).max(1e-3);
        (self.slopes.0.max((x - THREAD_ERROR - start) / passed), self.slopes.1.min((x + THREAD_ERROR - start) / passed))
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
struct Span {
    start: f64,
    end: f64,
}

#[derive(Clone, Debug, Default)]
struct Run {
    /// Time of each moment and where its entries and its earlier sightings start.
    moments: Vec<(f64, usize, usize)>,
    entries: Vec<Entry>,
    /// See `Moment::earlier`.
    earlier: Vec<(f64, Entry)>,
    threads: BTreeMap<u32, Thread>,
}

impl Run {
    fn start(&self) -> f64 {
        self.moments.first().map_or(f64::INFINITY, |m| m.0)
    }

    fn end(&self) -> f64 {
        self.moments.last().map_or(f64::NEG_INFINITY, |m| m.0)
    }

    /// Logs a moment and returns it as it will be read back.
    fn add(&mut self, Moment { time, things, earlier }: Moment) -> Moment {
        self.moments.push((time, self.entries.len(), self.earlier.len()));
        self.entries.extend(things.iter().map(Entry::pack));
        self.earlier.extend(earlier.iter().map(|(time, thing)| (*time, Entry::pack(thing))));

        for (time, thing) in earlier.iter().map(|(time, thing)| (*time, thing)).chain(things.iter().map(|thing| (time, thing))) {
            let (at, x) = (time as f32, thing.rect.center().x);
            match self.threads.get_mut(&thing.id) {
                Some(thread) if at > thread.latest.0 => thread.extend(thing.label, at, x),
                // Seen here before, in the part that was watched twice.
                Some(_) => {}
                None => drop(self.threads.insert(thing.id, Thread::new(thing.label, at, x))),
            }
        }
        self.moment(self.moments.len() - 1)
    }

    fn moment(&self, index: usize) -> Moment {
        let mut moment = Moment::default();
        self.recall(index, &mut moment);
        moment
    }

    /// Reads a moment into `moment`, so that going through hours of them needs no new memory.
    fn recall(&self, index: usize, moment: &mut Moment) {
        let (time, first, first_earlier) = self.moments[index];
        let (last, last_earlier) = self.moments.get(index + 1).map_or((self.entries.len(), self.earlier.len()), |next| (next.1, next.2));
        moment.time = time;
        moment.things.clear();
        moment.things.extend(self.entries[first..last].iter().map(|entry| entry.unpack()));
        moment.earlier.clear();
        moment.earlier.extend(self.earlier[first_earlier..last_earlier].iter().map(|(time, entry)| (*time, entry.unpack())));
    }

    fn replay(&self, runner: &mut Runner, aspect: f32) {
        runner.begin();
        let mut moment = Moment::default();
        for index in 0..self.moments.len() {
            self.recall(index, &mut moment);
            runner.look(&moment, aspect);
        }
    }
}

/// How a logged moment goes on from what was logged before.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Stretch {
    /// It follows the last moment.
    Same,
    /// It begins a stretch of its own.
    New,
    /// It goes on where an older stretch ended.
    Continued,
}

#[derive(Clone, Debug, Default)]
pub struct History {
    /// The run being written, if any, is the last one.
    runs: Vec<Run>,
    /// Since when the last run is being written. What is older was logged before.
    writing: Option<f64>,
}

impl History {
    /// Ends the current stretch, because the video jumped.
    pub fn pause(&mut self) {
        self.writing = None;
    }

    /// Logs a moment unless it comes too soon after the last one or was already logged. Returns it
    /// as it will be read back, and how it goes on from the others. Takes the `earlier` sightings only
    /// when it logs, so they wait for the next moment otherwise.
    pub fn log(&mut self, time: f64, things: &[Thing], earlier: &mut Vec<(f64, Thing)>) -> Option<(Moment, Stretch)> {
        let known = if self.writing.is_some() { &self.runs[..self.runs.len() - 1] } else { &self.runs[..] };
        if known.iter().any(|run| (run.start()..=run.end()).contains(&time)) {
            self.writing = None;
            earlier.clear();
            return None;
        }
        let (stretch, since, run) = if let Some(since) = self.writing {
            (Stretch::Same, since, self.runs.pop()?)
        } else if let Some(index) = self.runs.iter().position(|run| (0.0..=SEAM).contains(&(time - run.end()))) {
            let run = self.runs.remove(index);
            (Stretch::Continued, run.end(), run)
        } else {
            (Stretch::New, time, Run::default())
        };
        self.runs.push(run);
        let run = self.runs.last_mut()?;
        if time - run.end() < RHYTHM - 1e-6 {
            return None;
        }
        self.writing = Some(since);
        // Sightings from before this stretch belong to video that was logged already, or to a cut.
        let earlier = earlier.drain(..).filter(|(at, _)| *at > since).collect();
        Some((run.add(Moment { time, things: things.to_vec(), earlier }), stretch))
    }

    /// A pattern that has looked at everything logged so far. The current stretch comes last, so the
    /// pattern can carry on from there.
    pub fn watched_by(&self, pattern: &Pattern, aspect: f32) -> Runner {
        let mut runner = Runner::new(pattern.clone());
        for run in &self.runs {
            run.replay(&mut runner, aspect);
        }
        if self.writing.is_none() {
            runner.begin();
        }
        runner
    }

    /// What the log knows about a moment: everything that was there at the logged moment next to it. What
    /// is also there on the other side is somewhere on the way from one to the other. A phone looks only a
    /// few times a second, so these can lie far apart.
    pub fn at(&self, time: f64) -> Vec<Thing> {
        let near = |run: &&Run| time >= run.start() - RHYTHM && time <= run.end() + RHYTHM;
        let Some(run) = self.runs.iter().find(near) else { return Vec::new() };
        let after = run.moments.partition_point(|moment| moment.0 < time);
        let (a, b) = (run.moment(after.saturating_sub(1)), run.moment(after.min(run.moments.len() - 1)));
        let share = if b.time > a.time { ((time - a.time) / (b.time - a.time)) as f32 } else { 0.0 };
        let (next, other, share) = if share < 0.5 { (a, b, share) } else { (b, a, 1.0 - share) };
        let place = |thing: Thing| {
            let there = other.things.iter().find(|one| one.id == thing.id);
            Thing { rect: there.map_or(thing.rect, |one| thing.rect.towards(&one.rect, share)), ..thing }
        };
        next.things.into_iter().map(place).collect()
    }

    /// Stretches of the video that were analysed, in order and joined where they meet.
    pub fn covered(&self) -> Vec<(f64, f64)> {
        let runs = self.runs.iter().filter(|run| !run.moments.is_empty());
        join(runs.map(|run| Span { start: run.start(), end: run.end() }).collect(), 4.0 * RHYTHM)
            .into_iter()
            .map(|span| (tidy(span.start), tidy(span.end)))
            .collect()
    }

    /// The path of everything that was there between two times, as plain numbers to keep it cheap: its
    /// number, its name, how many corners follow, and then a time and a place from left to right for
    /// each corner.
    pub fn threads(&self, from: f64, to: f64, into: &mut Vec<f32>) {
        into.clear();
        let runs = self.runs.iter().filter(|run| run.start() <= to && run.end() >= from);
        let (from, to) = (from as f32, to as f32);
        for (id, thread) in runs.flat_map(|run| &run.threads).filter(|(_, t)| t.corners[0].0 <= to && t.latest.0 >= from) {
            into.extend([*id as f32, f32::from(thread.label), thread.corners.len() as f32 + 1.0]);
            into.extend(thread.corners.iter().chain([&thread.latest]).flat_map(|&(time, x)| [time, x]));
        }
    }

    /// The kinds of things seen so far, in the order they first appeared. Goes by the name each thing
    /// has in the end, so a car that was called a bus for a moment does not make a bus.
    pub fn kinds(&self) -> Vec<u16> {
        let mut seen: BTreeMap<u16, (u32, f32)> = BTreeMap::new();
        for (&id, thread) in self.runs.iter().flat_map(|run| &run.threads) {
            let (first, seconds) = seen.entry(thread.label).or_insert((id, 0.0));
            *first = id.min(*first);
            *seconds += thread.latest.0 - thread.corners[0].0;
        }
        let mut kinds: Vec<(u32, u16)> =
            seen.into_iter().filter(|(_, (_, seconds))| *seconds >= LEAST_SEEN).map(|(label, (first, _))| (first, label)).collect();
        kinds.sort_unstable();
        kinds.into_iter().map(|(_, label)| label).collect()
    }
}

/// Milliseconds are enough for a timeline and keep the report short.
pub fn tidy(time: f64) -> f64 {
    (time * 1000.0).round() / 1000.0
}

fn join(mut spans: Vec<Span>, allowed_break: f64) -> Vec<Span> {
    spans.sort_by(|a, b| a.start.total_cmp(&b.start));
    let mut joined: Vec<Span> = Vec::with_capacity(spans.len());
    for span in spans {
        match joined.last_mut() {
            Some(last) if span.start - last.end <= allowed_break => {
                last.end = last.end.max(span.end);
            }
            _ => joined.push(span),
        }
    }
    joined
}

#[cfg(test)]
mod tests {
    use super::*;

    const CAR: u16 = 3;

    fn car(id: u32, x: f32) -> Thing {
        Thing { id, label: CAR, rect: Rect::new(x, 0.4, 0.1, 0.1), guessed: false }
    }

    fn watch(history: &mut History, from: f64, to: f64, things: &[Thing]) -> usize {
        let frames = ((to - from) * 30.0).round() as usize;
        (0..=frames).filter(|&i| history.log(from + i as f64 / 30.0, things, &mut Vec::new()).is_some()).count()
    }

    #[test]
    fn positions_survive_the_small_format() {
        for value in [-0.4_f32, 0.0, 0.123_456, 0.999, 1.4] {
            let thing = Thing { id: 9, label: CAR, rect: Rect::new(value, value, 0.31, 0.07), guessed: false };
            let back = Entry::pack(&thing).unpack();
            assert!((back.rect.x - value).abs() < 5e-5 && (back.rect.h - 0.07).abs() < 5e-5);
        }
    }

    #[test]
    fn logs_at_a_steady_rhythm_whatever_the_frame_rate() {
        let mut history = History::default();
        let logged = watch(&mut history, 0.0, 10.0, &[car(1, 0.1)]);
        assert!((145..=151).contains(&logged), "logged {logged} moments in ten seconds");
    }

    #[test]
    fn a_stretch_watched_twice_is_logged_once() {
        let mut history = History::default();
        watch(&mut history, 0.0, 10.0, &[car(1, 0.1)]);
        history.pause();
        assert_eq!(watch(&mut history, 4.0, 9.9, &[car(2, 0.1)]), 0);
        assert!(watch(&mut history, 10.0, 12.0, &[car(2, 0.1)]) > 20, "new video after it is logged again");
        let covered = history.covered();
        assert!(covered.len() == 1 && covered[0].0 == 0.0 && (covered[0].1 - 12.0).abs() < 0.1, "{covered:?}");
    }

    #[test]
    fn a_stretch_goes_on_where_it_ended() {
        let mut history = History::default();
        watch(&mut history, 0.0, 3.0, &[car(1, 0.1)]);
        history.pause();
        watch(&mut history, 40.0, 41.0, &[car(2, 0.1)]);
        history.pause();
        watch(&mut history, 1.0, 6.0, &[car(1, 0.1)]);
        assert_eq!(history.runs.len(), 2);
        assert!((history.runs[1].start(), history.runs[1].threads.len()) == (0.0, 1));
        let mut numbers = Vec::new();
        history.threads(0.0, 9.0, &mut numbers);
        let times: Vec<f32> = numbers[3..].as_chunks::<2>().0.iter().map(|corner| corner[0]).collect();
        assert!(times.is_sorted() && *times.last().expect("a corner") > 5.9, "{times:?}");
    }

    #[test]
    fn a_stretch_stops_where_known_video_begins() {
        let mut history = History::default();
        watch(&mut history, 20.0, 30.0, &[car(1, 0.1)]);
        history.pause();
        watch(&mut history, 10.0, 25.0, &[car(2, 0.1)]);
        let covered = history.covered();
        assert_eq!(covered.len(), 1);
        assert!((covered[0].0 - 10.0).abs() < 0.01 && (covered[0].1 - 30.0).abs() < 0.1);
    }

    #[test]
    fn kinds_go_by_the_final_name_and_need_some_time() {
        const BUS: u16 = 6;
        const DOG: u16 = 18;
        let named = |id, label| Thing { label, ..car(id, 0.1) };
        let mut history = History::default();
        watch(&mut history, 0.0, 0.3, &[named(1, BUS), named(2, DOG)]);
        assert!(history.kinds().is_empty(), "nothing was there for long enough yet");
        watch(&mut history, 0.4, 3.0, &[named(3, 1), named(1, CAR)]);
        assert_eq!(history.kinds(), [CAR, 1], "in the order they appeared, without the bus and the dog");
    }

    #[test]
    fn a_thread_needs_few_corners_and_stays_true() {
        let mut history = History::default();
        // Drives right for four seconds, waits for three and goes back.
        let path = |t: f64| match t {
            t if t < 4.0 => 0.1 + 0.2 * t,
            t if t < 7.0 => 0.9,
            t => 0.9 - 0.1 * (t - 7.0),
        };
        for i in 0..=360 {
            let time = f64::from(i) / 30.0;
            history.log(time, &[car(5, path(time) as f32 - 0.05)], &mut Vec::new());
        }
        let mut numbers = Vec::new();
        history.threads(0.0, 12.0, &mut numbers);
        assert_eq!((numbers[0], numbers[1]), (5.0, f32::from(CAR)));
        let corners: Vec<(f32, f32)> = numbers[3..].as_chunks::<2>().0.iter().map(|&[time, x]| (time, x)).collect();
        assert_eq!(corners.len(), numbers[2] as usize);
        assert!((4..=7).contains(&corners.len()), "{} corners for three straight pieces", corners.len());
        for pair in corners.windows(2) {
            let ((t0, x0), (t1, x1)) = (pair[0], pair[1]);
            let middle = f64::from(t0 + t1) / 2.0;
            assert!((f64::from(x0 + x1) / 2.0 - path(middle)).abs() < 0.02, "off the path at {middle}");
        }
    }

    #[test]
    fn remembers_what_was_there_at_a_moment() {
        let mut history = History::default();
        watch(&mut history, 5.0, 6.0, &[car(1, 0.1)]);
        history.pause();
        watch(&mut history, 20.0, 21.0, &[car(2, 0.5)]);
        let ids = |time| history.at(time).iter().map(|thing| thing.id).collect::<Vec<_>>();
        assert_eq!((ids(5.5), ids(20.31), ids(21.04)), (vec![1], vec![2], vec![2]));
        assert!(ids(12.0).is_empty() && ids(4.0).is_empty() && ids(21.5).is_empty());
        assert!(History::default().at(1.0).is_empty());
    }

    #[test]
    fn remembers_what_was_there_between_two_looks_of_a_slow_phone() {
        let mut history = History::default();
        history.log(1.0, &[car(1, 0.1), car(2, 0.7)], &mut Vec::new());
        history.log(1.5, &[car(1, 0.3)], &mut Vec::new());
        let seen = |time| history.at(time).iter().map(|thing| (thing.id, (thing.rect.x * 100.0).round())).collect::<Vec<_>>();
        assert_eq!((seen(1.0), seen(1.5)), (vec![(1, 10.0), (2, 70.0)], vec![(1, 30.0)]));
        assert_eq!((seen(1.2), seen(1.4)), (vec![(1, 18.0), (2, 70.0)], vec![(1, 26.0)]));
        assert_eq!((seen(0.95), seen(1.55), seen(1.6)), (vec![(1, 10.0), (2, 70.0)], vec![(1, 30.0)], vec![]));
    }

    #[test]
    fn earlier_sightings_wait_for_the_next_moment_and_stay_in_their_stretch() {
        let mut history = History::default();
        history.log(5.0, &[], &mut Vec::new());
        let mut earlier = vec![(4.9, car(1, 0.1)), (5.02, car(1, 0.2))];
        assert!(history.log(5.03, &[car(1, 0.21)], &mut earlier).is_none());
        assert_eq!(earlier.len(), 2, "too soon to log, so they wait");
        let (moment, _) = history.log(5.1, &[car(1, 0.25)], &mut earlier).expect("a moment");
        assert_eq!(moment.earlier.iter().map(|e| e.0).collect::<Vec<_>>(), [5.02]);
        assert!(earlier.is_empty());
        let mut numbers = Vec::new();
        history.threads(0.0, 9.0, &mut numbers);
        assert!((numbers[3] - 5.02).abs() < 1e-4, "the thread starts at the first sighting");
    }

    #[test]
    fn only_threads_of_the_shown_part_are_handed_out() {
        let mut history = History::default();
        for id in 0..10 {
            watch(&mut history, f64::from(id) * 10.0, f64::from(id) * 10.0 + 5.0, &[car(id, 0.1)]);
        }
        let ids = |from, to| {
            let (mut numbers, mut ids, mut at) = (Vec::new(), Vec::new(), 0);
            history.threads(from, to, &mut numbers);
            while at < numbers.len() {
                ids.push(numbers[at] as u32);
                at += 3 + 2 * numbers[at + 2] as usize;
            }
            ids
        };
        assert_eq!((ids(18.0, 32.0), ids(26.0, 29.0), ids(0.0, 100.0).len()), (vec![2, 3], vec![], 10));
    }

    #[test]
    fn a_pattern_added_later_sees_what_already_happened() {
        let mut history = History::default();
        let mut live = Runner::new(serde_json::from_str(r#"{"id":1,"kind":"crosses","from":[0.5,0],"to":[0.5,1]}"#).expect("a line"));
        for i in 0..90 {
            let time = f64::from(i) / 30.0;
            if let Some((moment, _)) = history.log(time, &[car(1, 0.1 + 0.25 * time as f32)], &mut Vec::new()) {
                live.look(&moment, 1.78);
            }
        }
        let later = history.watched_by(&live.pattern, 1.78);
        assert_eq!(live.events.len(), 1);
        assert_eq!(later.events, live.events);
    }
}
