//! Notices when an edited video jumps to another shot.
//!
//! Each frame arrives as a tiny grid of average colours. Movement changes some cells, even a lot
//! when a face passes close to the camera; a cut changes most of them at once.

/// Numbers per cell: red, green and blue.
const COLOURS: usize = 3;
/// A cell looks different from this average change on, 0 to 1.
const DIFFERENT: f32 = 0.05;
/// The share of cells that has to look different. Black bars never change, so not all of them.
const MOST: f32 = 0.65;
/// Average change over all cells that a cut has at least.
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
        let cells = self.previous.chunks(COLOURS).zip(grid.chunks(COLOURS));
        let changes: Vec<f32> = cells.map(|(a, b)| a.iter().zip(b).map(|(a, b)| (a - b).abs()).sum::<f32>() / a.len() as f32).collect();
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
