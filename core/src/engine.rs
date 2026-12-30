//! One watched video: takes what the models found and keeps things, patterns and timeline current.
//!
//! For each analysed frame the order is `arrive` (did the video jump or cut?), `see` (what was
//! found) and `show` (what is on screen now). Slower models may call `see` in between.

use std::collections::BTreeSet;

use serde::Serialize;

use crate::{
    cuts::CutFinder,
    geometry::Rect,
    history::{History, Stretch, tidy},
    patterns::{Event, Pattern, Runner, Thing},
    tracker::{Detection, Newcomer, Settings, Sighting, Tracker},
};

/// Clocks of embedded players wobble; only a step back larger than this is a jump.
const BACK: f64 = 0.35;
/// Standing still is fine, but skipping more than this many seconds at once is a jump.
const AHEAD: f64 = 2.0;
/// A thing that overlaps this much with one from the log, at the same moment, is that one. When it
/// overlaps with the one of its own number less than `ELSEWHERE`, the two were mixed up.
const SAME_PLACE: f32 = 0.5;
const ELSEWHERE: f32 = 0.2;
/// The report names this many events, the newest ones. The others are only counted.
const LATEST: usize = 60;

/// Which model a box came from.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Source {
    Live = 0,
    Words = 1,
    Marked = 2,
}

impl TryFrom<u32> for Source {
    type Error = ();

    fn try_from(value: u32) -> Result<Self, ()> {
        match value {
            0 => Ok(Self::Live),
            1 => Ok(Self::Words),
            2 => Ok(Self::Marked),
            _ => Err(()),
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Arrival {
    /// The viewer moved to another moment of the video.
    pub jumped: bool,
    /// The video itself changed to another shot.
    pub cut: bool,
}

/// How often a pattern happened: with an amount above zero, and back.
#[derive(Serialize)]
struct Count {
    pattern: u32,
    there: usize,
    back: usize,
}

/// What the page writes down a few times a second. It must not grow with the video, or an hour in a
/// busy street would bring the page to a halt.
#[derive(Serialize)]
struct Report {
    covered: Vec<(f64, f64)>,
    kinds: Vec<u16>,
    counts: Vec<Count>,
    /// The newest first.
    latest: Vec<Event>,
}

#[derive(Debug)]
pub struct Engine {
    trackers: [Tracker; 3],
    cut_finder: CutFinder,
    history: History,
    runners: Vec<Runner>,
    shown: Vec<(Source, Sighting)>,
    /// Where things were before they got their number, until the next moment is logged.
    earlier: Vec<(f64, Thing)>,
    last_id: u32,
    time: Option<f64>,
    aspect: f32,
    revision: u32,
}

impl Default for Engine {
    fn default() -> Self {
        Self {
            trackers: [Settings::LIVE, Settings::WORDS, Settings::MARKED].map(Tracker::new),
            cut_finder: CutFinder::default(),
            history: History::default(),
            runners: Vec::new(),
            shown: Vec::new(),
            earlier: Vec::new(),
            last_id: 0,
            time: None,
            aspect: 16.0 / 9.0,
            revision: 0,
        }
    }
}

impl Engine {
    /// A frame from `time` is about to be described. `grid` is its tiny colour grid, or empty.
    pub fn arrive(&mut self, grid: &[f32], time: f64, aspect: f32) -> Arrival {
        if aspect.is_finite() && aspect > 0.0 {
            self.aspect = aspect;
        }
        let jumped = self.time.is_some_and(|last| time < last - BACK || time > last + AHEAD);
        if jumped {
            self.history.pause();
            self.cut_finder.clear();
        }
        let cut = self.cut_finder.check(grid);
        if jumped || cut {
            self.trackers.iter_mut().for_each(Tracker::clear);
            self.earlier.clear();
        }
        self.time = Some(time);
        Arrival { jumped, cut }
    }

    /// Takes what a model found. In a part that was watched before, things get back the numbers they
    /// had then, so a car on screen stays the one the timeline shows.
    pub fn see(&mut self, source: Source, detections: &[Detection], time: f64) {
        let logged = self.history.at(time);
        let mut taken = self.recognise(source, &logged, time);
        let newcomers = self.trackers[source as usize].step(detections, time, |label, rect| {
            let id = same_thing(&logged, &taken, label, rect).unwrap_or_else(|| {
                self.last_id += 1;
                self.last_id
            });
            taken.push(id);
            id
        });
        for Newcomer { id, label, path } in newcomers {
            self.earlier.extend(path.into_iter().map(|(at, rect)| (at, Thing { id, label, rect, guessed: false })));
        }
    }

    /// Compares what is followed with the log of an earlier time that this part was watched. Something
    /// may be followed since before the log knew it, and two things that passed each other may have
    /// been mixed up. Returns all numbers that are in use.
    fn recognise(&mut self, source: Source, logged: &[Thing], time: f64) -> Vec<u32> {
        let is_stranger = |thing: &Sighting| {
            let own = logged.iter().find(|known| known.id == thing.id);
            own.is_none_or(|known| known.rect.iou(&thing.rect) < ELSEWHERE)
        };
        let mut taken: Vec<u32> = Vec::new();
        let mut strangers: Vec<Sighting> = Vec::new();
        for (index, tracker) in self.trackers.iter().enumerate() {
            for thing in tracker.numbered(time) {
                if index == source as usize && !logged.is_empty() && is_stranger(&thing) {
                    strangers.push(thing);
                } else {
                    taken.push(thing.id);
                }
            }
        }
        let mut changes = Vec::new();
        for Sighting { id, label, rect, .. } in strangers {
            let number = match same_thing(logged, &taken, label, &rect) {
                Some(known) => known,
                // Its number belongs to something else at this moment, and nobody saw this one before.
                None if taken.contains(&id) || logged.iter().any(|known| known.id == id) => {
                    self.last_id += 1;
                    self.last_id
                }
                None => id,
            };
            taken.push(number);
            changes.push((id, number));
        }
        self.trackers[source as usize].renumber(&changes);
        taken
    }

    /// What is on screen at `time`, carried forward from the last analysed frame. Logs nothing, so
    /// the picture can be redrawn as often as the screen likes.
    ///
    /// Right after a jump nothing has been seen often enough yet, and in a paused video it never
    /// will be. If this part was watched before, the log knows what is there.
    pub fn peek(&mut self, time: f64) -> &[(Source, Sighting)] {
        self.look(time);
        if self.shown.is_empty() {
            let recalled = self.history.at(time).into_iter().map(|Thing { id, label, rect, .. }| Sighting {
                id,
                label,
                rect,
                score: 1.0,
                guessed: true,
            });
            self.shown.extend(recalled.map(|sighting| (Source::Live, sighting)));
        }
        &self.shown
    }

    fn look(&mut self, time: f64) {
        self.shown.clear();
        for source in [Source::Live, Source::Words, Source::Marked] {
            self.shown.extend(self.trackers[source as usize].visible(time).map(|sighting| (source, sighting)));
        }
    }

    /// Updates what is on screen at `time`, logs it and lets the patterns look at it.
    pub fn show(&mut self, time: f64) -> &[(Source, Sighting)] {
        self.look(time);
        let things: Vec<Thing> =
            self.shown.iter().map(|(_, s)| Thing { id: s.id, label: s.label, rect: s.rect, guessed: s.guessed }).collect();
        if let Some((moment, stretch)) = self.history.log(time, &things, &mut self.earlier) {
            for runner in &mut self.runners {
                match stretch {
                    Stretch::Same => runner.look(&moment, self.aspect),
                    Stretch::New => {
                        runner.begin();
                        runner.look(&moment, self.aspect);
                    }
                    // Whatever was going on when it ended goes on now, so the pattern needs to know it.
                    Stretch::Continued => *runner = self.history.watched_by(&runner.pattern, self.aspect),
                }
            }
            self.revision = self.revision.wrapping_add(1);
        }
        &self.shown
    }

    /// Replaces the list of patterns. New and changed ones look back over the whole log.
    pub fn set_patterns(&mut self, patterns: Vec<Pattern>) {
        let mut known = std::mem::take(&mut self.runners);
        for pattern in patterns {
            let runner = match known.iter().position(|runner| runner.pattern == pattern) {
                Some(index) => known.swap_remove(index),
                None => self.history.watched_by(&pattern, self.aspect),
            };
            self.runners.push(runner);
        }
        self.revision = self.revision.wrapping_add(1);
    }

    /// Forgets the video but keeps the patterns.
    pub fn reset(&mut self) {
        let patterns = self.runners.drain(..).map(|runner| Runner::new(runner.pattern)).collect();
        let revision = self.revision.wrapping_add(1);
        *self = Self { runners: patterns, revision, aspect: self.aspect, ..Self::default() };
    }

    /// Changes whenever `report` would.
    pub fn revision(&self) -> u32 {
        self.revision
    }

    /// See `History::threads`.
    pub fn threads(&self, from: f64, to: f64, into: &mut Vec<f32>) {
        self.history.threads(from, to, into);
    }

    /// Where something happened, for a timeline that shows the time between `from` and `to` on so
    /// many `columns`: a pattern, a time and an amount each. Of marks that would cover each other
    /// only one is handed out.
    pub fn marks(&self, from: f64, to: f64, columns: u32, into: &mut Vec<f32>) {
        into.clear();
        let mut drawn = BTreeSet::new();
        for event in self.runners.iter().flat_map(|runner| &runner.events).filter(|event| (from..=to).contains(&event.time)) {
            let column = ((event.time - from) / (to - from) * f64::from(columns)) as u32;
            if drawn.insert((event.pattern, column, event.amount > 0)) {
                into.extend([event.pattern as f32, event.time as f32, event.amount as f32]);
            }
        }
    }

    pub fn report(&self) -> String {
        let count = |runner: &Runner| {
            let there = runner.events.iter().filter(|event| event.amount > 0).count();
            Count { pattern: runner.pattern.id, there, back: runner.events.len() - there }
        };
        let report = Report {
            covered: self.history.covered(),
            kinds: self.history.kinds(),
            counts: self.runners.iter().map(count).collect(),
            latest: self.latest(),
        };
        serde_json::to_string(&report).unwrap_or_else(|_| String::from("{}"))
    }

    fn latest(&self) -> Vec<Event> {
        let newest_first = |a: &&Event, b: &&Event| b.time.total_cmp(&a.time);
        let mut events: Vec<&Event> = self.runners.iter().flat_map(|runner| &runner.events).collect();
        if events.len() > LATEST {
            events.select_nth_unstable_by(LATEST, newest_first);
            events.truncate(LATEST);
        }
        events.sort_by(newest_first);
        events.into_iter().map(|event| Event { time: tidy(event.time), ..event.clone() }).collect()
    }
}

/// The number of the logged thing that is at the same place under the same name, unless it is taken.
fn same_thing(logged: &[Thing], taken: &[u32], label: u16, rect: &Rect) -> Option<u32> {
    let free = logged.iter().filter(|thing| thing.label == label && !taken.contains(&thing.id));
    let nearest = free.map(|thing| (thing.rect.iou(rect), thing.id)).max_by(|a, b| a.0.total_cmp(&b.0));
    nearest.filter(|(shared, _)| *shared >= SAME_PLACE).map(|(_, id)| id)
}

#[cfg(test)]
mod tests {
    use super::*;

    const CAR: u16 = 3;
    const FPS: f64 = 30.0;

    fn car(x: f32) -> Detection {
        Detection { rect: Rect::new(x, 0.4, 0.1, 0.1), score: 0.9, label: CAR }
    }

    /// Plays the same clip every time: a car crosses the middle at 2 seconds, another at 5.
    fn watch(engine: &mut Engine, from: f64, to: f64) {
        for i in 0..((to - from) * FPS) as usize {
            let time = from + i as f64 / FPS;
            engine.arrive(&[], time, 1.78);
            let mut found = Vec::new();
            for start in [0.0, 3.0] {
                let x = 0.05 + 0.2 * (time - start) as f32;
                if time >= start && x < 0.9 {
                    found.push(car(x));
                }
            }
            engine.see(Source::Live, &found, time);
            engine.show(time);
        }
    }

    fn line() -> Vec<Pattern> {
        serde_json::from_str(r#"[{"id":1,"labels":[3],"kind":"crosses","from":[0.5,1],"to":[0.5,0]}]"#).expect("a line")
    }

    fn events(engine: &Engine) -> Vec<Event> {
        engine.runners.iter().flat_map(|r| r.events.clone()).collect()
    }

    #[test]
    fn counts_cars_live() {
        let mut engine = Engine::default();
        engine.set_patterns(line());
        watch(&mut engine, 0.0, 8.0);
        let seen = events(&engine);
        assert_eq!(seen.len(), 2);
        assert!(seen.iter().all(|e| e.amount == 1));
        assert!((seen[0].time - 2.0).abs() < 0.2 && (seen[1].time - 5.0).abs() < 0.2);
    }

    #[test]
    fn a_line_drawn_afterwards_gives_the_same_count() {
        let (mut before, mut after) = (Engine::default(), Engine::default());
        before.set_patterns(line());
        watch(&mut before, 0.0, 8.0);
        watch(&mut after, 0.0, 8.0);
        after.set_patterns(line());
        assert_eq!(events(&before), events(&after));
    }

    #[test]
    fn a_car_that_appears_right_before_the_line_is_counted() {
        let (mut live, mut later) = (Engine::default(), Engine::default());
        live.set_patterns(line());
        for i in 0..60 {
            let time = f64::from(i) / FPS;
            // Comes out from behind something at 1 second, a hand before the line.
            let found: Vec<Detection> = if time < 1.0 { vec![] } else { vec![car(0.44 + 0.3 * (time - 1.0) as f32)] };
            for engine in [&mut live, &mut later] {
                engine.arrive(&[], time, 1.78);
                engine.see(Source::Live, &found, time);
                engine.show(time);
            }
        }
        assert_eq!(events(&live).len(), 1);
        assert!((events(&live)[0].time - 1.04).abs() < 0.04, "at {}", events(&live)[0].time);
        later.set_patterns(line());
        assert_eq!(events(&live), events(&later), "live and later agree");
    }

    #[test]
    fn watching_again_does_not_count_again() {
        let mut engine = Engine::default();
        engine.set_patterns(line());
        watch(&mut engine, 0.0, 8.0);
        watch(&mut engine, 1.0, 8.0);
        watch(&mut engine, 0.0, 8.0);
        assert_eq!(events(&engine).len(), 2);
    }

    #[test]
    fn a_crossing_right_where_someone_jumped_back_is_counted() {
        // The cars cross at 2 and at 5 seconds. Whoever goes back just before must not miss them.
        for seam in [1.9, 1.95, 2.0, 2.05, 2.1, 4.9, 5.0, 5.1] {
            let (mut live, mut later) = (Engine::default(), Engine::default());
            live.set_patterns(line());
            for engine in [&mut live, &mut later] {
                watch(engine, 0.0, seam);
                watch(engine, seam - 1.0, 8.0);
            }
            assert_eq!(events(&live).len(), 2, "went back at {seam}");
            later.set_patterns(line());
            assert_eq!(events(&live), events(&later), "live and later agree at {seam}");
        }
    }

    #[test]
    fn a_car_that_was_not_recognised_again_is_not_counted_twice() {
        let mut engine = Engine::default();
        engine.set_patterns(line());
        let drive = |engine: &mut Engine, from: f64, to: f64, size: f32| {
            for i in 0..((to - from) * FPS) as usize {
                let time = from + i as f64 / FPS;
                engine.arrive(&[], time, 1.78);
                let x = 0.05 + 0.2 * time as f32;
                engine.see(Source::Live, &[Detection { rect: Rect::new(x, 0.4, size, size), score: 0.9, label: CAR }], time);
                engine.show(time);
            }
        };
        // It crosses at 2 seconds. The second time its box looks so different that it gets a new
        // number, right after the part that was counted already.
        drive(&mut engine, 0.0, 2.1, 0.1);
        assert_eq!(events(&engine).len(), 1);
        drive(&mut engine, 1.95, 4.0, 0.19);
        assert_eq!(events(&engine).len(), 1);
    }

    #[test]
    fn things_keep_their_numbers_when_a_part_is_watched_again() {
        let mut engine = Engine::default();
        watch(&mut engine, 0.0, 8.0);
        let numbers = |engine: &Engine| engine.shown.iter().map(|s| s.1.id).collect::<Vec<_>>();
        watch(&mut engine, 3.0, 4.0);
        assert_eq!(numbers(&engine), [1, 2], "both cars are on screen at 4 seconds");
        watch(&mut engine, 0.0, 1.0);
        assert_eq!((numbers(&engine), engine.last_id), (vec![1], 2));
    }

    #[test]
    fn mixed_up_numbers_are_put_right_when_a_part_is_watched_again() {
        let mut engine = Engine::default();
        watch(&mut engine, 0.0, 8.0);
        watch(&mut engine, 3.0, 4.0);
        let numbers = |engine: &Engine| engine.shown.iter().map(|s| s.1.id).collect::<Vec<_>>();
        assert_eq!(numbers(&engine), [1, 2]);
        // As if the tracker had taken one car for the other when they passed.
        engine.trackers[0].renumber(&[(1, 2), (2, 1)]);
        watch(&mut engine, 4.0, 4.2);
        assert_eq!(numbers(&engine), [1, 2]);
    }

    #[test]
    fn a_thing_noticed_earlier_the_second_time_still_gets_its_number_back() {
        let mut engine = Engine::default();
        // The first time, the car is only recognised from 1 second on.
        for (first, seen_from) in [(true, 1.0), (false, 0.0)] {
            for i in 0..60 {
                let time = f64::from(i) / FPS;
                let found = if time < seen_from { vec![] } else { vec![car(0.1 + 0.2 * time as f32)] };
                engine.arrive(&[], time, 1.78);
                engine.see(Source::Live, &found, time);
                engine.show(time);
            }
            assert_eq!(engine.shown[0].1.id, 1, "watched for the first time: {first}");
        }
    }

    #[test]
    fn a_jump_in_a_paused_video_shows_what_the_log_knows() {
        let mut engine = Engine::default();
        watch(&mut engine, 0.0, 8.0);
        engine.arrive(&[], 2.0, 1.78);
        engine.see(Source::Live, &[car(0.45)], 2.0);
        assert!(engine.show(2.0).is_empty(), "one look is not enough to believe it");
        let recalled = engine.peek(2.0);
        assert_eq!((recalled.len(), recalled[0].1.id), (1, 1));
        assert!((recalled[0].1.rect.x - 0.45).abs() < 0.02);
    }

    #[test]
    fn a_line_drawn_in_the_middle_counts_past_and_future() {
        let mut engine = Engine::default();
        watch(&mut engine, 0.0, 3.5);
        engine.set_patterns(line());
        assert_eq!(events(&engine).len(), 1);
        watch(&mut engine, 3.5, 8.0);
        assert_eq!(events(&engine).len(), 2);
    }

    #[test]
    fn jumps_and_cuts_let_go_of_everything_followed() {
        let mut engine = Engine::default();
        watch(&mut engine, 0.0, 1.0);
        assert!(!engine.shown.is_empty());
        assert_eq!(engine.arrive(&[], 20.0, 1.78), Arrival { jumped: true, cut: false });
        assert!(engine.show(20.0).is_empty());

        let (dark, bright) = (vec![0.1; 432], vec![0.8; 432]);
        engine.arrive(&dark, 20.03, 1.78);
        assert_eq!(engine.arrive(&bright, 20.07, 1.78), Arrival { jumped: false, cut: true });
    }

    #[test]
    fn a_wobbling_clock_is_not_a_jump() {
        let mut engine = Engine::default();
        for time in [5.0, 5.1, 5.02, 5.2, 5.2, 5.9] {
            assert!(!engine.arrive(&[], time, 1.78).jumped, "at {time}");
        }
        assert!(engine.arrive(&[], 5.3, 1.78).jumped);
    }

    #[test]
    fn looking_between_frames_moves_things_but_logs_nothing() {
        let mut engine = Engine::default();
        watch(&mut engine, 0.0, 1.0);
        let (revision, now) = (engine.revision(), engine.peek(0.97)[0].1.rect.x);
        let soon = engine.peek(1.07)[0].1.rect.x;
        assert!(soon - now > 0.01 && soon - now < 0.03, "moved {}", soon - now);
        assert_eq!(engine.revision(), revision);
        assert!(engine.peek(9.0).is_empty(), "nothing is shown long after it was last seen");
    }

    #[test]
    fn on_a_slow_phone_everything_stays_on_screen_while_the_video_goes_round() {
        let mut engine = Engine::default();
        // Half a second for every picture. A car drives past and is back at the start after 4 seconds.
        let look = |engine: &mut Engine, time: f64| {
            engine.arrive(&[], time, 1.78);
            engine.see(Source::Live, &[car(0.05 + 0.2 * time as f32)], time);
            engine.show(time);
        };
        for round in 0..2 {
            for picture in 0..80 {
                let now = f64::from(picture) / 20.0;
                // The answer that is here by now is about a picture from half a second ago.
                if picture % 10 == 0 && picture > 0 {
                    look(&mut engine, now - 0.5);
                }
                let shown = engine.peek(now);
                // It takes two looks to believe in the car, and the second answer is here after a second.
                // The next time round, the log knows it from the second look on.
                if now >= if round == 0 { 1.0 } else { 0.5 } {
                    assert_eq!(shown.len(), 1, "round {round}, at {now}");
                    let off = shown[0].1.rect.x - (0.05 + 0.2 * now as f32);
                    assert!(shown[0].1.id == 1 && off.abs() < 0.03, "round {round}, at {now}: number {}, off by {off}", shown[0].1.id);
                }
            }
        }
    }

    #[test]
    fn slow_models_join_the_same_screen() {
        let mut engine = Engine::default();
        let word = |x| Detection { rect: Rect::new(x, 0.1, 0.1, 0.1), score: 0.6, label: 1000 };
        for i in 0..30 {
            let time = f64::from(i) / FPS;
            engine.arrive(&[], time, 1.78);
            engine.see(Source::Live, &[car(0.2)], time);
            if i % 6 == 0 {
                engine.see(Source::Words, &[word(0.6)], time - 0.15);
            }
            engine.show(time);
        }
        let sources: Vec<Source> = engine.shown.iter().map(|s| s.0).collect();
        assert_eq!(sources, vec![Source::Live, Source::Words]);
        assert!(engine.report().contains("\"kinds\":[3,1000]"), "{}", engine.report());
    }

    #[test]
    fn starting_over_keeps_the_patterns_and_drops_the_rest() {
        let mut engine = Engine::default();
        engine.set_patterns(line());
        watch(&mut engine, 0.0, 4.0);
        let before = engine.revision();
        engine.reset();
        assert_ne!(engine.revision(), before);
        assert!(events(&engine).is_empty());
        watch(&mut engine, 0.0, 4.0);
        assert_eq!(events(&engine).len(), 1);
    }

    #[test]
    fn the_report_reads_as_expected() {
        let mut engine = Engine::default();
        engine.set_patterns(line());
        watch(&mut engine, 0.0, 3.0);
        let report: serde_json::Value = serde_json::from_str(&engine.report()).expect("valid JSON");
        assert_eq!(report["latest"][0]["pattern"], 1);
        assert_eq!(report["counts"], serde_json::json!([{ "pattern": 1, "there": 1, "back": 0 }]));
        assert_eq!(report["kinds"][0], 3);
        assert_eq!(report["covered"][0][0], 0.0);
    }

    #[test]
    fn hours_of_events_do_not_make_the_report_grow() {
        let mut engine = Engine::default();
        engine.set_patterns(line());
        let event = |i: u32| Event {
            pattern: 1,
            time: f64::from(i % 5000),
            label: CAR,
            things: vec![i],
            amount: if i.is_multiple_of(4) { -1 } else { 1 },
        };
        engine.runners[0].events = (0..20_000).map(event).collect();
        let report: serde_json::Value = serde_json::from_str(&engine.report()).expect("valid JSON");
        assert_eq!(report["counts"][0], serde_json::json!({ "pattern": 1, "there": 15_000, "back": 5000 }));
        let times: Vec<f64> = report["latest"].as_array().expect("a list").iter().map(|e| e["time"].as_f64().expect("a time")).collect();
        assert_eq!((times.len(), times[0], times[59]), (60, 4999.0, 4985.0), "the newest first");

        let mut marks = Vec::new();
        engine.marks(0.0, 5000.0, 100, &mut marks);
        assert_eq!(marks.len() / 3, 200, "one for each column and direction");
        engine.marks(10.0, 11.0, 100, &mut marks);
        assert!(marks.as_chunks::<3>().0.iter().all(|mark| (10.0..=11.0).contains(&mark[1])) && !marks.is_empty());
    }
}
