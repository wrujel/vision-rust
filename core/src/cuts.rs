//! Notices when an edited video jumps to another shot.
//!
//! Each frame arrives as a tiny grid of average colours. Movement changes some cells, even a lot
//! when a face passes close to the camera; a cut changes most of them at once.
//!
//! Old videos, wide films and those made for phones do not fill the picture. The black bars around
//! them never change and would hide a cut, so only what lies between them counts.

/// Numbers per cell: red, green and blue.
const COLOURS: usize = 3;
/// Cells in a row of the grid.
const COLUMNS: usize = 16;
/// A cell is black when none of its colours is brighter than this, 0 to 1.
const BLACK: f32 = 0.06;
/// Below this share of all cells it is no picture between bars but a light in the dark.
const LEAST_PART: f32 = 0.25;
/// A cell looks different from this average change on, 0 to 1.
const DIFFERENT: f32 = 0.05;
/// The share of cells that has to look different. A logo or a clear sky may stay as it is.
const MOST: f32 = 0.65;
/// Average change of a cell that a cut has at least.
const LEAST_CHANGE: f32 = 0.10;
/// A cut also has to stand out this much from the usual change, so a shaking camera or a busy
/// crowd is not taken for one.
const STANDS_OUT: f32 = 2.0;

#[derive(Clone, Debug, Default)]
pub struct CutFinder {
    previous: Vec<f32>,
    usual_change: f32,
}

impl CutFinder {
    pub fn clear(&mut self) {
        self.previous.clear();
        self.usual_change = 0.0;
    }

    /// Returns whether `grid` starts a new shot.
    pub fn check(&mut self, grid: &[f32]) -> bool {
        if grid.is_empty() || grid.iter().any(|v| !v.is_finite()) {
            return false;
        }
        if self.previous.len() != grid.len() {
            self.clear();
            self.previous.extend_from_slice(grid);
            return false;
        }
        let changes = changes_between_bars(&self.previous, grid);
        self.previous.copy_from_slice(grid);
        let count = changes.len() as f32;
        let change = changes.iter().sum::<f32>() / count;
        let share = changes.iter().filter(|&&change| change > DIFFERENT).count() as f32 / count;
        let cut = share >= MOST && change > LEAST_CHANGE && change > STANDS_OUT * self.usual_change;
        if cut {
            self.usual_change = 0.0;
        } else {
            self.usual_change += 0.15 * (change - self.usual_change);
        }
        cut
    }
}

struct Cell {
    x: usize,
    y: usize,
    change: f32,
    /// Not black in at least one of the two frames.
    lit: bool,
}

/// How much each cell changed, without the bars that are black in both frames.
fn changes_between_bars(before: &[f32], after: &[f32]) -> Vec<f32> {
    let pairs = before.chunks(COLOURS).zip(after.chunks(COLOURS)).enumerate();
    let cells: Vec<Cell> = pairs
        .map(|(i, (a, b))| Cell {
            x: i % COLUMNS,
            y: i / COLUMNS,
            change: a.iter().zip(b).map(|(a, b)| (a - b).abs()).sum::<f32>() / a.len() as f32,
            lit: a.iter().chain(b).any(|&colour| colour > BLACK),
        })
        .collect();
    let span = |of: fn(&Cell) -> usize| {
        let lit = cells.iter().filter(|cell| cell.lit).map(of);
        lit.clone().min().unwrap_or(0)..=lit.max().unwrap_or(0)
    };
    let (columns, rows) = (span(|cell| cell.x), span(|cell| cell.y));
    let inside: Vec<f32> =
        cells.iter().filter(|cell| columns.contains(&cell.x) && rows.contains(&cell.y)).map(|cell| cell.change).collect();
    let is_picture = inside.len() as f32 >= LEAST_PART * cells.len() as f32;
    if is_picture { inside } else { cells.iter().map(|cell| cell.change).collect() }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scene(base: f32, wobble: f32) -> Vec<f32> {
        (0..432).map(|i| (base + wobble * ((i * 37 % 11) as f32 / 11.0 - 0.5)).clamp(0.0, 1.0)).collect()
    }

    #[test]
    fn a_new_shot_is_a_cut_and_a_steady_one_is_not() {
        let mut finder = CutFinder::default();
        assert!(!finder.check(&scene(0.3, 0.1)), "the first frame has nothing to compare with");
        for i in 0..20 {
            assert!(!finder.check(&scene(0.3 + 0.002 * i as f32, 0.1)));
        }
        assert!(finder.check(&scene(0.7, 0.3)));
        assert!(!finder.check(&scene(0.7, 0.3)));
    }

    #[test]
    fn a_face_passing_close_to_the_camera_is_not_a_cut() {
        let mut finder = CutFinder::default();
        let street = scene(0.5, 0.2);
        let mut with_face = street.clone();
        with_face[..432 * 55 / 100].fill(0.05);
        for _ in 0..5 {
            assert!(!finder.check(&street));
        }
        assert!(!finder.check(&with_face));
        assert!(!finder.check(&street));
    }

    #[test]
    fn a_cut_between_black_bars_is_still_a_cut() {
        let mut finder = CutFinder::default();
        let wide = |base| [vec![0.0; 72], scene(base, 0.2)[..288].to_vec(), vec![0.0; 72]].concat();
        finder.check(&wide(0.3));
        assert!(finder.check(&wide(0.6)));
    }

    /// A frame of 16 by 12 cells that is black outside these columns.
    fn narrow(columns: std::ops::RangeInclusive<usize>, colour: impl Fn(usize) -> f32) -> Vec<f32> {
        (0..192).flat_map(|i| [if columns.contains(&(i % 16)) { colour(i) } else { 0.0 }; 3]).collect()
    }

    #[test]
    fn bars_beside_a_narrow_video_do_not_hide_a_cut() {
        for columns in [2..=13, 5..=10] {
            let mut finder = CutFinder::default();
            // One cell in five looks the same in both shots.
            let first = narrow(columns.clone(), |_| 0.3);
            let second = narrow(columns, |i| if i % 5 == 0 { 0.3 } else { 0.6 });
            assert!((0..5).all(|_| !finder.check(&first)));
            assert!(finder.check(&second));
            assert!(!finder.check(&second));
        }
    }

    #[test]
    fn a_light_in_the_dark_is_not_a_cut() {
        let mut finder = CutFinder::default();
        assert!(!finder.check(&narrow(7..=8, |_| 0.1)));
        assert!(!finder.check(&narrow(7..=8, |_| 0.9)));
    }

    #[test]
    fn a_slow_fade_is_not_a_cut() {
        let mut finder = CutFinder::default();
        assert!((0..40).all(|i| !finder.check(&scene(0.9 - 0.02 * i as f32, 0.1))));
    }

    #[test]
    fn a_shaking_camera_is_not_a_row_of_cuts() {
        let mut finder = CutFinder::default();
        finder.check(&scene(0.5, 0.1));
        let cuts = (0..60).filter(|i| finder.check(&scene(if i % 2 == 0 { 0.56 } else { 0.47 }, 0.1))).count();
        assert_eq!(cuts, 0);
    }

    #[test]
    fn missing_or_broken_pictures_are_ignored() {
        let mut finder = CutFinder::default();
        assert!(!finder.check(&[]));
        finder.check(&scene(0.2, 0.1));
        assert!(!finder.check(&[f32::NAN; 432]));
        assert!(!finder.check(&[0.9; 12]), "another size starts over");
    }
}
