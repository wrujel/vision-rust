//! Gives each detected thing a number and keeps that number while the thing moves.
//!
//! The method follows ByteTrack (sure boxes first, then weak boxes to carry a thing through a
//! moment of doubt) and C-BIoU (boxes are compared with a border around them, so a fast thing is
//! still matched when frames are far apart). A thing that is partly hidden keeps its full size.

use crate::{assign::pair_up, covered::Covered, geometry::Rect, motion::Motion};

/// What it costs to leave a thing without a box. Costs of allowed pairs run from 0 to about this.
const ALONE: f32 = 0.8;
/// A box from this score up can hide what is behind it.
const HIDES: f32 = 0.4;
/// While a thing is partly hidden, its remembered width fades towards what is in sight, with this
/// time constant in seconds. Otherwise one wrong, too wide box would last until it is free again.
const WIDTH_FADE: f32 = 1.0;
/// Two sightings are enough for a number when they are at least this many seconds apart. What a
/// detector only imagines is gone by then.
const APART: f64 = 0.2;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Detection {
    pub rect: Rect,
    pub score: f32,
    pub label: u16,
}

#[derive(Clone, Copy, Debug)]
pub struct Settings {
    /// A box from this score up can start a new thing.
    pub strong: f32,
    /// A box between this score and `strong` can only continue a thing already followed.
    pub weak: f32,
    /// A thing gets its number after this many sightings, spread over at least `settle` seconds,
    /// when its average score, with 0 for every miss, is at least `trust`.
    pub sightings: u32,
    pub settle: f64,
    pub trust: f32,
    /// Seconds a thing stays on screen after it was last seen. With a slow source it is longer, see
    /// `Tracker::linger`.
    pub linger: f64,
    /// Seconds after which an unseen thing is forgotten.
    pub forget: f64,
    /// Match by name alone, for a source that follows one known thing per name.
    pub one_per_label: bool,
}

impl Settings {
    /// For the detector that runs on every frame it can.
    pub const LIVE: Self =
        Self { strong: 0.5, weak: 0.2, sightings: 3, settle: 0.12, trust: 0.45, linger: 0.25, forget: 1.2, one_per_label: false };
    /// For the word search, which answers a few times a second and is less sure of itself.
    pub const WORDS: Self =
        Self { strong: 0.3, weak: 0.15, sightings: 2, settle: 0.0, trust: 0.0, linger: 0.8, forget: 2.0, one_per_label: false };
    /// For things the viewer marked: the mask tracker already knows which is which.
    pub const MARKED: Self =
        Self { strong: 0.05, weak: 0.05, sightings: 1, settle: 0.0, trust: 0.0, linger: 0.3, forget: 1.0, one_per_label: true };
}

/// A detected box and which of its sides something nearer covers.
#[derive(Clone, Copy, Debug)]
struct Seen {
    found: Detection,
    covered: Covered,
    /// How much of a remembered width still counts since the last frame.
    keep: f32,
}

impl Seen {
    /// The whole box, if this is a thing that is usually as wide as `place`.
    fn whole(&self, place: &Rect) -> Rect {
        let rect = &self.found.rect;
        self.covered.complete(rect, rect.w + self.keep * (place.w - rect.w))
    }
}

#[derive(Clone, Debug)]
struct Track {
    /// 0 until the thing has been seen often enough to be trusted.
    id: u32,
    score: f32,
    /// How strongly each name was seen, so one wrong name does not rename the thing.
    votes: Vec<(u16, f32)>,
    motion: Motion,
    born: f64,
    seen: f64,
    sightings: u32,
    missed: u32,
    /// Frames since the first sighting, with and without this thing.
    frames: u32,
    /// Where the thing was before it got its number.
    path: Vec<(f64, Rect)>,
}

impl Track {
    fn new(seen: &Seen, time: f64) -> Self {
        let Detection { rect, score, label } = seen.found;
        Self {
            id: 0,
            score,
            votes: vec![(label, score)],
            motion: Motion::new(&rect),
            born: time,
            seen: time,
            sightings: 1,
            missed: 0,
            frames: 1,
            path: vec![(time, rect)],
        }
    }

    fn label(&self) -> u16 {
        self.votes.iter().fold((0, f32::MIN), |best, &vote| if vote.1 > best.1 { vote } else { best }).0
    }

    fn sight(&mut self, seen: &Seen, time: f64) {
        let Detection { score, label, .. } = seen.found;
        self.motion.correct(&seen.whole(&self.motion.rect()));
        self.score = score;
        self.seen = time;
        self.sightings += 1;
        self.missed = 0;
        if self.id == 0 {
            self.path.push((time, self.motion.rect()));
        }
        match self.votes.iter_mut().find(|(known, _)| *known == label) {
            Some((_, weight)) => *weight += score,
            None => self.votes.push((label, score)),
        }
    }

    /// Where the thing should be `ahead` seconds after the last frame.
    fn at(&self, ahead: f32) -> Sighting {
        Sighting { id: self.id, label: self.label(), rect: self.motion.glimpse(ahead), score: self.score, guessed: self.missed > 0 }
    }

    fn is_trusted(&self, time: f64, settings: &Settings) -> bool {
        let evidence: f32 = self.votes.iter().map(|vote| vote.1).sum();
        let age = time - self.born;
        let is_settled = self.sightings >= settings.sightings && age >= settings.settle;
        (is_settled || self.sightings >= 2 && age >= APART) && evidence >= settings.trust * self.frames as f32
    }
}

/// Seconds between the last few looks of a source. A computer looks at every picture, a phone only a
/// few times a second.
#[derive(Clone, Copy, Debug, Default)]
struct Rhythm([f64; 5]);

impl Rhythm {
    fn note(&mut self, passed: f64) {
        if self.0[0] == 0.0 {
            // The first one has to do for all, or the first things on screen would flash.
            self.0 = [passed; 5];
        }
        self.0.rotate_right(1);
        self.0[0] = passed;
    }

    /// The second longest, so that a single hold-up changes nothing.
    fn usual(&self) -> f64 {
        let mut sorted = self.0;
        sorted.sort_by(f64::total_cmp);
        sorted[3]
    }
}

/// A thing as it should be shown at one moment.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Sighting {
    pub id: u32,
    pub label: u16,
    pub rect: Rect,
    pub score: f32,
    /// Its source did not find it the last time it looked; this is where it should be.
    pub guessed: bool,
}

/// A thing that just got its number, and where it was until then.
#[derive(Clone, Debug)]
pub struct Newcomer {
    pub id: u32,
    pub label: u16,
    pub path: Vec<(f64, Rect)>,
}

#[derive(Clone, Debug)]
pub struct Tracker {
    settings: Settings,
    tracks: Vec<Track>,
    /// When its source looked last, unless the video has jumped or changed to another shot since.
    looked: Option<f64>,
    rhythm: Rhythm,
}

impl Tracker {
    pub fn new(settings: Settings) -> Self {
        Self { settings, tracks: Vec::new(), looked: None, rhythm: Rhythm::default() }
    }

    /// Forgets everything followed so far.
    pub fn clear(&mut self) {
        self.tracks.clear();
        self.looked = None;
    }

    /// Seconds a thing stays on screen after it was last seen. An answer is late: it is about a picture
    /// from one look ago and has to last until the next one arrives. So by then it is two looks old. The
    /// third is for a thing that was missed once, which would flash otherwise. A little more is needed
    /// because neither pictures nor answers come evenly.
    fn linger(&self) -> f64 {
        self.settings.linger.max(3.3 * self.rhythm.usual() + 0.1)
    }

    /// Seconds from the last look until `time`.
    fn since(&self, time: f64) -> f64 {
        self.looked.map_or(0.0, |looked| (time - looked).max(0.0))
    }

    /// Everything that is followed now and has a number, in sight or not, and where it is at `time`.
    pub fn numbered(&self, time: f64) -> impl Iterator<Item = Sighting> + '_ {
        let ahead = self.since(time) as f32;
        self.tracks.iter().filter(|track| track.id != 0).map(move |track| track.at(ahead))
    }

    /// Gives things other numbers, all at once, so that two of them can also swap theirs.
    pub fn renumber(&mut self, changes: &[(u32, u32)]) {
        for track in &mut self.tracks {
            if let Some((_, to)) = changes.iter().find(|(from, _)| *from == track.id) {
                track.id = *to;
            }
        }
    }

    /// Takes the boxes found at `time` and returns the things that got their number just now.
    /// `number` chooses it, from what the thing is and where.
    pub fn step(&mut self, detections: &[Detection], time: f64, mut number: impl FnMut(u16, &Rect) -> u32) -> Vec<Newcomer> {
        let passed = self.since(time);
        if passed > 0.0 {
            self.rhythm.note(passed);
        }
        self.looked = Some(time);
        let (passed, linger) = (passed as f32, self.linger());
        for track in &mut self.tracks {
            track.motion.advance(passed, track.missed > 0);
            track.frames += 1;
        }

        let settings = self.settings;
        let (mut strong, mut weak): (Vec<_>, Vec<_>) =
            look_behind(without_doubles(detections, settings.weak), (-passed / WIDTH_FADE).exp())
                .into_iter()
                .partition(|seen| seen.found.score >= settings.strong);
        let mut open: Vec<usize> = (0..self.tracks.len()).collect();

        if settings.one_per_label {
            self.link(&mut open, &mut strong, time, |track, _, seen| (track.label() == seen.found.label).then_some(0.0));
        } else {
            for (border, least) in [(0.3, 0.3), (0.6, 0.2)] {
                self.link(&mut open, &mut strong, time, |track, place, seen| likeness(track, place, seen, border, least));
            }
            self.link(&mut open, &mut weak, time, |track, place, seen| {
                let near = place.iou(&seen.whole(place));
                (track.label() == seen.found.label && time - track.seen <= linger && near >= 0.45).then_some(1.0 - near)
            });
        }

        for index in open {
            self.tracks[index].missed += 1;
        }
        self.tracks.extend(strong.iter().map(|seen| Track::new(seen, time)));

        self.tracks.retain(|t| if t.id == 0 { t.missed < 2 } else { time - t.seen <= settings.forget.max(linger) });
        let mut newcomers = Vec::new();
        for track in &mut self.tracks {
            if track.id == 0 && track.is_trusted(time, &settings) {
                track.id = number(track.label(), &track.motion.rect());
                newcomers.push(Newcomer { id: track.id, label: track.label(), path: std::mem::take(&mut track.path) });
            }
        }
        newcomers
    }

    /// Everything to show at `time`. A slow source is carried forward along its last known path.
    pub fn visible(&self, time: f64) -> impl Iterator<Item = Sighting> + '_ {
        let (ahead, linger) = (self.since(time) as f32, self.linger());
        self.tracks.iter().filter(move |t| t.id != 0 && (time - t.seen).abs() <= linger).map(move |t| t.at(ahead))
    }

    /// Pairs open tracks with boxes and takes the matched ones off both lists.
    fn link(&mut self, open: &mut Vec<usize>, boxes: &mut Vec<Seen>, time: f64, cost: impl Fn(&Track, &Rect, &Seen) -> Option<f32>) {
        if open.is_empty() || boxes.is_empty() {
            return;
        }
        let places: Vec<Rect> = open.iter().map(|&index| self.tracks[index].motion.rect()).collect();
        let pairs = pair_up(open.len(), boxes.len(), ALONE, |row, column| cost(&self.tracks[open[row]], &places[row], &boxes[column]));

        let mut used = vec![false; boxes.len()];
        let mut unmatched = Vec::new();
        for (row, column) in pairs.into_iter().enumerate() {
            if let Some(column) = column {
                used[column] = true;
                self.tracks[open[row]].sight(&boxes[column], time);
            } else {
                unmatched.push(open[row]);
            }
        }
        *open = unmatched;
        let mut used = used.into_iter();
        boxes.retain(|_| !used.next().unwrap_or(false));
    }
}

/// Lower is a better match, `None` is no match. A box with another name must overlap a lot:
/// that is the same thing under a wrong name, such as a car called a truck for one frame.
fn likeness(track: &Track, place: &Rect, seen: &Seen, border: f32, least: f32) -> Option<f32> {
    let whole = seen.whole(place);
    let near = place.grown(border).iou(&whole.grown(border));
    if track.label() == seen.found.label { (near >= least).then_some(1.0 - near) } else { (place.iou(&whole) >= 0.6).then_some(1.3 - near) }
}

/// Notes for each box which of its sides are covered by the others.
fn look_behind(detections: Vec<Detection>, keep: f32) -> Vec<Seen> {
    let see = |(index, &found): (usize, &Detection)| {
        let others = detections.iter().enumerate().filter(|(other, d)| *other != index && d.score >= HIDES).map(|(_, d)| &d.rect);
        Seen { found, covered: Covered::by(&found.rect, others), keep }
    };
    detections.iter().enumerate().map(see).collect()
}

/// Drops broken boxes and boxes that repeat a surer one.
fn without_doubles(detections: &[Detection], least: f32) -> Vec<Detection> {
    let mut sorted: Vec<Detection> = detections.iter().copied().filter(|d| d.score >= least && d.rect.is_sane()).collect();
    sorted.sort_by(|a, b| b.score.total_cmp(&a.score));
    let mut kept: Vec<Detection> = Vec::with_capacity(sorted.len());
    for found in sorted {
        let repeats = kept.iter().any(|other| {
            let shared = other.rect.iou(&found.rect);
            shared > 0.92 || (shared > 0.75 && other.label == found.label)
        });
        if !repeats {
            kept.push(found);
        }
    }
    kept
}

#[cfg(test)]
mod tests {
    use super::*;

    const CAR: u16 = 3;
    const TRUCK: u16 = 8;

    fn at(x: f32, y: f32, score: f32, label: u16) -> Detection {
        Detection { rect: Rect::new(x, y, 0.1, 0.1), score, label }
    }

    struct Run {
        tracker: Tracker,
        last_id: u32,
        time: f64,
        fps: f64,
    }

    impl Run {
        fn new(settings: Settings, fps: f64) -> Self {
            Self { tracker: Tracker::new(settings), last_id: 0, time: 0.0, fps }
        }

        fn frame(&mut self, found: &[Detection]) -> Vec<Sighting> {
            self.time += 1.0 / self.fps;
            self.tracker.step(found, self.time, |_, _| {
                self.last_id += 1;
                self.last_id
            });
            self.tracker.visible(self.time).collect()
        }
    }

    #[test]
    fn keeps_one_number_while_a_thing_moves_at_any_speed_of_analysis() {
        for fps in [6.0, 15.0, 35.0] {
            let mut run = Run::new(Settings::LIVE, fps);
            let mut shown = Vec::new();
            for i in 0..(3.0 * fps) as usize {
                shown = run.frame(&[at(0.1 + 0.2 * i as f32 / fps as f32, 0.5, 0.9, CAR)]);
            }
            assert_eq!((shown.len(), run.last_id), (1, 1), "at {fps} frames a second");
            assert_eq!((shown[0].id, shown[0].label), (1, CAR));
        }
    }

    /// Every answer arrives one look late. Until then the screen goes by the one before.
    fn watch_slowly(settings: Settings, took: f64, seen: impl Fn(usize) -> bool) -> Vec<usize> {
        let mut run = Run::new(settings, 1.0 / took);
        let mut shown = Vec::new();
        for look in 0..12 {
            let car = [at(0.1 + 0.1 * (look as f64 * took) as f32, 0.5, 0.9, CAR)];
            run.frame(if seen(look) { &car } else { &[] });
            shown.extend((0..10).map(|step| run.tracker.visible(run.time + took * (1.0 + f64::from(step) / 10.0)).count()));
        }
        assert_eq!(run.last_id, 1, "with {took} seconds a look");
        shown
    }

    #[test]
    fn a_thing_does_not_flash_between_slow_answers() {
        for took in [0.03, 0.1, 0.25, 0.5, 1.0] {
            let shown = watch_slowly(Settings::LIVE, took, |_| true);
            let first = shown.iter().position(|&count| count > 0).expect("it is shown");
            assert!(shown[first..].iter().all(|&count| count == 1), "with {took} seconds a look: {shown:?}");
            assert!((first / 10) as f64 * took <= 0.2_f64.max(took), "believed after look {} of {took} seconds", first / 10);
        }
    }

    #[test]
    fn one_miss_does_not_make_a_thing_flash() {
        for took in [0.03, 0.1, 0.25, 0.5] {
            let shown = watch_slowly(Settings::LIVE, took, |look| look != 8);
            assert!(shown[60..].iter().all(|&count| count == 1), "with {took} seconds a look: {shown:?}");
        }
    }

    #[test]
    fn a_thing_that_is_gone_leaves_the_screen_soon() {
        for (took, most) in [(0.03, 0.26), (0.1, 0.45), (0.5, 1.8)] {
            let mut run = Run::new(Settings::LIVE, 1.0 / took);
            for _ in 0..10 {
                run.frame(&[at(0.5, 0.5, 0.9, CAR)]);
            }
            let seen = run.time;
            while run.time - seen < most {
                run.frame(&[]);
            }
            assert_eq!(run.tracker.visible(run.time).count(), 0, "with {took} seconds a look");
        }
    }

    #[test]
    fn a_single_hold_up_does_not_make_things_stay() {
        let mut run = Run::new(Settings::LIVE, 30.0);
        for _ in 0..15 {
            run.frame(&[at(0.5, 0.5, 0.9, CAR)]);
        }
        run.time += 1.0;
        run.frame(&[at(0.5, 0.5, 0.9, CAR)]);
        assert_eq!(run.tracker.visible(run.time + 0.24).count(), 1);
        assert_eq!(run.tracker.visible(run.time + 0.27).count(), 0);
    }

    #[test]
    fn a_flash_of_a_frame_or_two_never_shows() {
        let mut run = Run::new(Settings::LIVE, 35.0);
        for found in [&[at(0.5, 0.5, 0.8, CAR)][..], &[at(0.5, 0.5, 0.8, CAR)], &[], &[], &[]] {
            assert!(run.frame(found).is_empty());
        }
        assert_eq!(run.last_id, 0, "a flash must not use up a number");
    }

    #[test]
    fn finds_a_thing_again_after_it_was_hidden_for_a_moment() {
        let mut run = Run::new(Settings::LIVE, 30.0);
        let mut x = 0.1;
        for i in 0..75 {
            x += 0.2 / 30.0;
            let hidden = (30..48).contains(&i);
            let shown = if hidden { run.frame(&[]) } else { run.frame(&[at(x, 0.5, 0.9, CAR)]) };
            if i > 60 {
                assert_eq!(shown[0].id, 1);
            }
            if i == 45 {
                assert!(shown.is_empty(), "a hidden thing leaves the screen");
            }
        }
        assert_eq!(run.last_id, 1);
    }

    #[test]
    fn forgets_a_thing_that_stays_away() {
        let mut run = Run::new(Settings::LIVE, 30.0);
        for _ in 0..15 {
            run.frame(&[at(0.5, 0.5, 0.9, CAR)]);
        }
        for _ in 0..45 {
            run.frame(&[]);
        }
        for _ in 0..15 {
            run.frame(&[at(0.5, 0.5, 0.9, CAR)]);
        }
        assert_eq!(run.last_id, 2);
    }

    #[test]
    fn two_things_passing_each_other_keep_their_numbers() {
        let mut run = Run::new(Settings::LIVE, 30.0);
        let mut shown = Vec::new();
        for i in 0..90 {
            let way = 0.6 * i as f32 / 90.0;
            shown = run.frame(&[at(0.1 + way, 0.50, 0.9, CAR), at(0.8 - way, 0.53, 0.9, CAR)]);
        }
        let right = shown.iter().find(|s| s.rect.y < 0.515).expect("the one going right");
        let left = shown.iter().find(|s| s.rect.y >= 0.515).expect("the one going left");
        assert!(right.rect.x > left.rect.x);
        assert_eq!(run.last_id, 2);
    }

    #[test]
    fn a_wrong_name_for_a_moment_does_not_rename_a_thing() {
        let mut run = Run::new(Settings::LIVE, 30.0);
        let mut shown = Vec::new();
        for i in 0..40 {
            let label = if i % 10 == 9 { TRUCK } else { CAR };
            shown = run.frame(&[at(0.5, 0.5, 0.9, label)]);
        }
        assert_eq!((run.last_id, shown[0].label), (1, CAR));
    }

    #[test]
    fn weak_boxes_continue_a_thing_but_never_start_one() {
        let mut run = Run::new(Settings::LIVE, 30.0);
        for _ in 0..30 {
            assert!(run.frame(&[at(0.2, 0.2, 0.35, CAR)]).is_empty());
        }
        for _ in 0..10 {
            run.frame(&[at(0.6, 0.6, 0.9, CAR)]);
        }
        for _ in 0..30 {
            assert_eq!(run.frame(&[at(0.6, 0.6, 0.35, CAR)]).len(), 1);
        }
    }

    #[test]
    fn repeated_and_broken_boxes_are_dropped() {
        let broken = Detection { rect: Rect::new(f32::NAN, 0.0, 0.1, 0.1), score: 0.9, label: CAR };
        let kept = without_doubles(
            &[at(0.5, 0.5, 0.6, CAR), at(0.505, 0.5, 0.9, CAR), at(0.5, 0.5, 0.7, TRUCK), broken, at(0.1, 0.1, 0.1, CAR)],
            0.2,
        );
        assert_eq!(kept.len(), 2);
        assert_eq!((kept[0].score, kept[1].label), (0.9, TRUCK));
    }

    #[test]
    fn slow_answers_move_smoothly_between_searches() {
        let mut run = Run::new(Settings::WORDS, 5.0);
        for i in 0..10 {
            run.frame(&[at(0.1 + 0.04 * i as f32, 0.5, 0.5, CAR)]);
        }
        let now = run.tracker.visible(run.time).next().expect("still followed").rect.x;
        let soon = run.tracker.visible(run.time + 0.1).next().expect("still followed").rect.x;
        assert!(soon - now > 0.01 && soon - now < 0.03, "moved {}", soon - now);
    }

    #[test]
    fn a_marked_thing_may_jump_and_stays_itself() {
        let mut run = Run::new(Settings::MARKED, 15.0);
        run.frame(&[at(0.1, 0.1, 0.9, 2000)]);
        let shown = run.frame(&[at(0.8, 0.7, 0.9, 2000)]);
        assert_eq!((shown.len(), run.last_id), (1, 1));
    }
}
