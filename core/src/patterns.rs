//! Rules about what the followed things do: pass a line, enter an area, stay, gather, meet.
//!
//! A pattern only ever looks at recorded moments, in order. Running it live and running it again
//! later over the same moments therefore gives the same answer, which is what lets someone draw a
//! line after the cars have passed and still get the count.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

use crate::geometry::{Point, Rect, is_inside, paths_cross, signed_distance, size_across};

type Corner = [f32; 2];

/// A thing this close to a line is on neither side yet: at least so many picture heights, and at
/// least this share of its own size. Boxes tremble, and shrink when somebody passes in front.
const LINE_WIDTH: f32 = 0.006;
const OWN_SHARE: f32 = 0.1;
/// Being in, out or together counts once it has lasted this many seconds.
const HOLD: f64 = 0.15;
/// Leaving for less than this many seconds does not end a stay.
const SHORT_LEAVE: f64 = 0.5;
/// Too many at once counts after `CROWD_HOLD` seconds and is over after `APART` seconds without.
const CROWD_HOLD: f64 = 0.4;
const APART: f64 = 1.0;
/// What was not seen for this many seconds is forgotten: by then it has lost its number. Tidying up
/// every `TIDY` moments keeps a long video as quick as a short one.
const FORGET: f64 = 10.0;
const TIDY: u32 = 256;

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Pattern {
    pub id: u32,
    /// The names this pattern is about. An empty list means anything.
    #[serde(default)]
    pub labels: Vec<u16>,
    #[serde(flatten)]
    pub rule: Rule,
}

#[derive(Clone, Debug, Deserialize, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Rule {
    /// Passes a drawn line, in either direction.
    Crosses { from: Corner, to: Corner },
    /// Comes into a drawn area.
    Enters { area: Vec<Corner> },
    /// Stays in an area for some seconds. Without an area it is the whole picture.
    Stays {
        #[serde(default)]
        area: Vec<Corner>,
        seconds: f64,
    },
    /// More than this many at the same time, in an area or in the whole picture.
    Gathers {
        #[serde(default)]
        area: Vec<Corner>,
        more_than: u32,
    },
    /// Comes close to something else. A gap of 0 means the boxes touch.
    Meets {
        #[serde(default)]
        with: Vec<u16>,
        #[serde(default)]
        gap: f32,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Event {
    pub pattern: u32,
    pub time: f64,
    /// The name of the thing, or 0 when the event is about several names.
    pub label: u16,
    pub things: Vec<u32>,
    /// Crosses: 1 to the right-hand side of the line, -1 back. Gathers: the most seen at once.
    /// Everything else: 1.
    pub amount: i32,
}

/// One thing at one recorded moment.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Thing {
    pub id: u32,
    pub label: u16,
    pub rect: Rect,
    /// Not seen at this moment, only expected here. That is good enough to say that something
    /// stays, but never that it crossed a line.
    pub guessed: bool,
}

/// Everything a pattern looks at in one step.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Moment {
    pub time: f64,
    pub things: Vec<Thing>,
    /// Where things that got their number just now were before. Without it, a car that comes out
    /// from behind a truck right at a line would be across before anyone looks.
    pub earlier: Vec<(f64, Thing)>,
}

impl Moment {
    /// All positions in order, for rules that follow one thing at a time.
    fn positions(&self) -> impl Iterator<Item = (f64, &Thing)> {
        self.earlier.iter().map(|(time, thing)| (*time, thing)).chain(self.things.iter().map(|thing| (self.time, thing)))
    }
}

#[derive(Clone, Copy, Debug)]
struct Side {
    /// Positive on the right-hand side of the line.
    distance: f32,
    at: Point,
    time: f64,
}

#[derive(Clone, Copy, Debug)]
struct Presence {
    /// What the last moment said, and since when it has said so.
    inside: bool,
    since: f64,
    /// What has lasted long enough to be believed.
    settled: Option<bool>,
    last: f64,
}

/// Something that goes on for a while: a stay, a meeting.
#[derive(Clone, Copy, Debug)]
struct Spell {
    since: f64,
    last: f64,
    told: bool,
}

impl Spell {
    fn new(time: f64) -> Self {
        Self { since: time, last: time, told: false }
    }

    /// Continues the spell, or starts it over after a break longer than `allowed_break`.
    fn go_on(&mut self, time: f64, allowed_break: f64) {
        if time - self.last > allowed_break {
            *self = Self::new(time);
        }
        self.last = time;
    }

    /// True once, when the spell has lasted `seconds`.
    fn is_due(&mut self, seconds: f64) -> bool {
        let due = !self.told && self.last - self.since >= seconds;
        self.told |= due;
        due
    }
}

#[derive(Clone, Debug, Default)]
struct Memory {
    sides: BTreeMap<u32, Side>,
    presence: BTreeMap<u32, Presence>,
    stays: BTreeMap<u32, Spell>,
    meetings: BTreeMap<(u32, u32), Spell>,
    crowd: Option<(Spell, Option<usize>)>,
    /// Moments since the last tidying up.
    age: u32,
}

impl Memory {
    fn grow_older(&mut self, time: f64) {
        self.age += 1;
        if self.age < TIDY {
            return;
        }
        self.age = 0;
        self.sides.retain(|_, side| time - side.time < FORGET);
        self.presence.retain(|_, presence| time - presence.last < FORGET);
        self.stays.retain(|_, stay| time - stay.last < FORGET);
        self.meetings.retain(|_, meeting| time - meeting.last < FORGET);
    }
}

/// One pattern with everything it has noticed so far.
#[derive(Clone, Debug)]
pub struct Runner {
    pub pattern: Pattern,
    pub events: Vec<Event>,
    memory: Memory,
}

impl Runner {
    pub fn new(pattern: Pattern) -> Self {
        Self { pattern, events: Vec::new(), memory: Memory::default() }
    }

    /// Starts a new stretch of video: what happened before says nothing about what comes now.
    pub fn begin(&mut self) {
        self.memory = Memory::default();
    }

    pub fn look(&mut self, moment: &Moment, aspect: f32) {
        let Self { pattern, events, memory } = self;
        let Moment { time, things, .. } = moment;
        memory.grow_older(*time);
        let id = pattern.id;
        let about = |thing: &Thing| is_about(&pattern.labels, thing.label);
        let positions = moment.positions().filter(|(_, thing)| about(thing));
        match &pattern.rule {
            Rule::Crosses { from, to } => {
                let (a, b) = (Point::from(*from), Point::from(*to));
                for (time, thing) in positions.filter(|(_, thing)| !thing.guessed) {
                    // Crossing takes time. While the clock stands still, nothing can go there and back.
                    if memory.sides.get(&thing.id).is_some_and(|side| time <= side.time) {
                        continue;
                    }
                    let at = thing.rect.foot();
                    let distance = signed_distance(a, b, at, aspect);
                    if distance.abs() < LINE_WIDTH.max(OWN_SHARE * size_across(a, b, &thing.rect, aspect)) {
                        continue;
                    }
                    let Some(before) = memory.sides.insert(thing.id, Side { distance, at, time }) else { continue };
                    if (before.distance > 0.0) != (distance > 0.0) && paths_cross(before.at, at, a, b) {
                        let share = before.distance / (before.distance - distance);
                        let time = before.time + f64::from(share) * (time - before.time);
                        let amount = if distance > 0.0 { 1 } else { -1 };
                        events.push(Event { pattern: id, time, label: thing.label, things: vec![thing.id], amount });
                    }
                }
            }
            Rule::Enters { area } => {
                let area = corners(area);
                for (time, thing) in positions.filter(|(_, thing)| !thing.guessed) {
                    let inside = is_inside(&area, thing.rect.foot());
                    let state = memory.presence.entry(thing.id).or_insert(Presence { inside, since: time, settled: None, last: time });
                    state.last = time;
                    if state.inside != inside {
                        (state.inside, state.since) = (inside, time);
                    }
                    if time - state.since >= HOLD && state.settled != Some(inside) {
                        if inside && state.settled == Some(false) {
                            events.push(Event { pattern: id, time: state.since, label: thing.label, things: vec![thing.id], amount: 1 });
                        }
                        state.settled = Some(inside);
                    }
                }
            }
            Rule::Stays { area, seconds } => {
                let area = corners(area);
                for (time, thing) in positions {
                    if !is_in_reach(&area, thing) {
                        continue;
                    }
                    let stay = memory.stays.entry(thing.id).or_insert_with(|| Spell::new(time));
                    stay.go_on(time, SHORT_LEAVE);
                    if stay.is_due(*seconds) {
                        events.push(Event { pattern: id, time, label: thing.label, things: vec![thing.id], amount: 1 });
                    }
                }
            }
            Rule::Gathers { area, more_than } => {
                let area = corners(area);
                let present: Vec<&Thing> = things.iter().filter(|thing| about(thing) && is_in_reach(&area, thing)).collect();
                gather(&mut memory.crowd, events, pattern, *time, &present, *more_than);
            }
            Rule::Meets { with, gap } => {
                for (index, one) in things.iter().enumerate() {
                    for other in &things[index + 1..] {
                        let pair = (is_about(&pattern.labels, one.label) && is_about(with, other.label))
                            || (is_about(&pattern.labels, other.label) && is_about(with, one.label));
                        if !pair || one.rect.gap(&other.rect, aspect) > *gap {
                            continue;
                        }
                        let key = (one.id.min(other.id), one.id.max(other.id));
                        let meeting = memory.meetings.entry(key).or_insert_with(|| Spell::new(*time));
                        meeting.go_on(*time, APART);
                        if meeting.is_due(HOLD) {
                            let label = if one.label == other.label { one.label } else { 0 };
                            events.push(Event { pattern: id, time: meeting.since, label, things: vec![key.0, key.1], amount: 1 });
                        }
                    }
                }
            }
        }
    }
}

fn gather(
    crowd: &mut Option<(Spell, Option<usize>)>,
    events: &mut Vec<Event>,
    pattern: &Pattern,
    time: f64,
    present: &[&Thing],
    more_than: u32,
) {
    if present.len() as u32 <= more_than {
        if crowd.as_ref().is_some_and(|(spell, told)| time - spell.last > if told.is_some() { APART } else { HOLD }) {
            *crowd = None;
        }
        return;
    }
    let (spell, told) = crowd.get_or_insert_with(|| (Spell::new(time), None));
    spell.last = time;
    let amount = present.len() as i32;
    if let Some(index) = *told {
        events[index].amount = events[index].amount.max(amount);
    } else if spell.is_due(CROWD_HOLD) {
        *told = Some(events.len());
        let label = if let [only] = pattern.labels[..] { only } else { 0 };
        events.push(Event { pattern: pattern.id, time: spell.since, label, things: present.iter().map(|t| t.id).collect(), amount });
    }
}

fn is_about(labels: &[u16], label: u16) -> bool {
    labels.is_empty() || labels.contains(&label)
}

/// Without an area, the whole picture is in reach.
fn is_in_reach(area: &[Point], thing: &Thing) -> bool {
    area.is_empty() || is_inside(area, thing.rect.foot())
}

fn corners(area: &[Corner]) -> Vec<Point> {
    area.iter().copied().map(Point::from).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const PERSON: u16 = 1;
    const CAR: u16 = 3;
    const ASPECT: f32 = 16.0 / 9.0;
    const FPS: f64 = 12.0;

    fn runner(json: &str) -> Runner {
        Runner::new(serde_json::from_str(json).expect("a readable pattern"))
    }

    /// A thing whose foot is at (x, y).
    fn thing(id: u32, label: u16, x: f32, y: f32) -> Thing {
        Thing { id, label, rect: Rect::new(x - 0.05, y - 0.1, 0.1, 0.1), guessed: false }
    }

    fn at(time: f64, things: Vec<Thing>) -> Moment {
        Moment { time, things, earlier: Vec::new() }
    }

    /// Plays `seconds` of video where `scene` says what is there at each moment.
    fn play(runner: &mut Runner, seconds: f64, scene: impl Fn(f64) -> Vec<Thing>) {
        for i in 0..=(seconds * FPS) as usize {
            let time = i as f64 / FPS;
            runner.look(&at(time, scene(time)), ASPECT);
        }
    }

    #[test]
    fn counts_both_directions_over_a_line() {
        let mut line = runner(r#"{"id":7,"labels":[3],"kind":"crosses","from":[0.5,0.0],"to":[0.5,1.0]}"#);
        play(&mut line, 4.0, |t| {
            let way = 0.2 + 0.15 * t as f32;
            vec![thing(1, CAR, way, 0.5), thing(2, CAR, 1.0 - way, 0.8), thing(3, PERSON, way, 0.3)]
        });
        // The line runs downwards, so its right-hand side is the left half of the picture.
        let seen: Vec<_> = line.events.iter().map(|e| (e.things[0], e.amount)).collect();
        assert_eq!(seen.len(), 2, "the person is not a car");
        assert!(seen.contains(&(1, -1)) && seen.contains(&(2, 1)));
        assert!((line.events[0].time - 2.0).abs() < 0.2);
    }

    #[test]
    fn a_guessed_position_never_crosses_but_a_later_sighting_does() {
        let mut line = runner(r#"{"id":1,"kind":"crosses","from":[0.5,0.0],"to":[0.5,1.0]}"#);
        let guess = |x| Thing { guessed: true, ..thing(1, CAR, x, 0.5) };
        for (time, thing) in [(0.0, thing(1, CAR, 0.4, 0.5)), (0.1, guess(0.55)), (0.2, thing(1, CAR, 0.45, 0.5)), (0.3, guess(0.6))] {
            line.look(&at(time, vec![thing]), ASPECT);
        }
        assert!(line.events.is_empty());
        line.look(&at(0.6, vec![thing(1, CAR, 0.65, 0.5)]), ASPECT);
        assert_eq!(line.events.len(), 1, "hidden while it crossed, then seen on the other side");
    }

    #[test]
    fn a_crossing_just_before_a_thing_got_its_number_still_counts() {
        let mut line = runner(r#"{"id":1,"kind":"crosses","from":[0.5,0.0],"to":[0.5,1.0]}"#);
        let earlier = vec![(1.0, thing(1, CAR, 0.48, 0.5)), (1.1, thing(1, CAR, 0.52, 0.5))];
        line.look(&Moment { time: 1.2, things: vec![thing(1, CAR, 0.55, 0.5)], earlier }, ASPECT);
        assert_eq!(line.events.len(), 1);
        assert!((line.events[0].time - 1.05).abs() < 1e-6, "halfway between the two sightings");
        assert_eq!(line.events[0].amount, -1);
    }

    #[test]
    fn standing_on_a_line_is_not_a_row_of_crossings() {
        let mut line = runner(r#"{"id":1,"kind":"crosses","from":[0.0,0.5],"to":[1.0,0.5]}"#);
        play(&mut line, 5.0, |t| vec![thing(1, CAR, 0.5, 0.5 + 0.004 * (t * 40.0).sin() as f32)]);
        assert!(line.events.is_empty());
    }

    #[test]
    fn slipping_back_for_a_moment_is_not_another_crossing() {
        let mut line = runner(r#"{"id":1,"kind":"crosses","from":[0.5,0.0],"to":[0.5,1.0]}"#);
        let path = [0.40, 0.45, 0.505, 0.495, 0.504, 0.493, 0.52, 0.60];
        for (i, x) in path.into_iter().enumerate() {
            line.look(&at(i as f64 * 0.1, vec![thing(1, CAR, x, 0.5)]), ASPECT);
        }
        assert_eq!(line.events.len(), 1);
    }

    #[test]
    fn a_clock_that_stands_still_sees_no_crossing_twice() {
        let mut line = runner(r#"{"id":1,"kind":"crosses","from":[0.5,0.0],"to":[0.5,1.0]}"#);
        let sight = |time, x| (time, thing(1, CAR, x, 0.5));
        let earlier = vec![sight(1.0, 0.4), sight(1.0, 0.6), sight(1.0, 0.4), sight(1.0, 0.6)];
        line.look(&Moment { time: 1.25, things: vec![thing(1, CAR, 0.6, 0.5)], earlier }, ASPECT);
        assert_eq!(line.events.len(), 1);
    }

    #[test]
    fn what_left_long_ago_is_forgotten() {
        let mut line = runner(r#"{"id":1,"kind":"crosses","from":[0.5,0.0],"to":[0.5,1.0]}"#);
        // Every second another car, for ten minutes.
        play(&mut line, 600.0, |t| vec![thing(t as u32, CAR, 0.2 + 0.6 * t.fract() as f32, 0.5)]);
        assert_eq!(line.events.len(), 600);
        assert!(line.memory.sides.len() < 60, "{} are remembered", line.memory.sides.len());
    }

    #[test]
    fn going_around_the_end_of_a_line_does_not_count() {
        let mut line = runner(r#"{"id":1,"kind":"crosses","from":[0.4,0.5],"to":[0.6,0.5]}"#);
        play(&mut line, 2.0, |t| vec![thing(1, CAR, 0.8, 0.3 + 0.2 * t as f32)]);
        assert!(line.events.is_empty());
    }

    const LEFT_HALF: &str = r#"[[0,0],[0.5,0],[0.5,1],[0,1]]"#;

    #[test]
    fn entering_counts_once_and_being_there_from_the_start_does_not() {
        let mut door = runner(&format!(r#"{{"id":1,"kind":"enters","area":{LEFT_HALF}}}"#));
        play(&mut door, 4.0, |t| vec![thing(1, PERSON, 0.9 - 0.2 * t as f32, 0.5), thing(2, PERSON, 0.2, 0.5)]);
        assert_eq!(door.events.len(), 1);
        assert_eq!(door.events[0].things, vec![1]);
        assert!((door.events[0].time - 2.0).abs() < 0.15, "told as the moment it came in");
    }

    #[test]
    fn staying_is_told_once_after_the_given_time() {
        let mut bench = runner(&format!(r#"{{"id":1,"kind":"stays","seconds":2,"area":{LEFT_HALF}}}"#));
        play(&mut bench, 6.0, |t| {
            let away_for_a_moment = (1.0..1.3).contains(&t);
            vec![thing(1, PERSON, if away_for_a_moment { 0.7 } else { 0.3 }, 0.5), thing(2, PERSON, 0.8, 0.5)]
        });
        assert_eq!(bench.events.len(), 1);
        assert!((bench.events[0].time - 2.0).abs() < 0.2);
    }

    #[test]
    fn staying_without_an_area_means_the_whole_picture() {
        let mut anywhere = runner(r#"{"id":1,"kind":"stays","seconds":3}"#);
        play(&mut anywhere, 4.0, |t| vec![thing(1, PERSON, 0.1 + 0.2 * t as f32, 0.5)]);
        assert_eq!(anywhere.events.len(), 1);
    }

    #[test]
    fn a_crowd_is_one_event_with_its_largest_size() {
        let mut crowd = runner(r#"{"id":1,"labels":[1],"kind":"gathers","moreThan":2}"#);
        play(&mut crowd, 8.0, |t| {
            let people = if t < 1.0 {
                2
            } else if t < 3.0 {
                3
            } else if t < 5.0 {
                5
            } else {
                1
            };
            (1..=people).map(|id| thing(id, PERSON, 0.1 * id as f32, 0.5)).collect()
        });
        assert_eq!(crowd.events.len(), 1);
        assert_eq!((crowd.events[0].amount, crowd.events[0].label), (5, PERSON));
        assert!((crowd.events[0].time - 1.0).abs() < 0.1);
    }

    #[test]
    fn a_second_crowd_is_a_second_event() {
        let mut crowd = runner(r#"{"id":1,"kind":"gathers","moreThan":1}"#);
        play(&mut crowd, 8.0, |t| if (3.0..5.0).contains(&t) { vec![] } else { vec![thing(1, CAR, 0.2, 0.5), thing(2, CAR, 0.6, 0.5)] });
        assert_eq!(crowd.events.len(), 2);
    }

    #[test]
    fn a_meeting_is_told_once_until_they_part() {
        let mut meeting = runner(r#"{"id":1,"labels":[1],"kind":"meets","with":[3]}"#);
        play(&mut meeting, 10.0, |t| {
            let x = if (2.0..4.0).contains(&t) || t > 7.0 { 0.45 } else { 0.1 };
            vec![thing(1, PERSON, x, 0.5), thing(2, CAR, 0.5, 0.5), thing(3, CAR, 0.9, 0.5)]
        });
        assert_eq!(meeting.events.len(), 2);
        assert!(meeting.events.iter().all(|e| e.things == vec![1, 2] && e.label == 0));
    }

    #[test]
    fn a_new_stretch_forgets_where_things_were() {
        let mut line = runner(r#"{"id":1,"kind":"crosses","from":[0.5,0.0],"to":[0.5,1.0]}"#);
        line.look(&at(0.0, vec![thing(1, CAR, 0.2, 0.5)]), ASPECT);
        line.begin();
        line.look(&at(60.0, vec![thing(1, CAR, 0.8, 0.5)]), ASPECT);
        assert!(line.events.is_empty());
    }
}
