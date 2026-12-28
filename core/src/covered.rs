//! Works out which sides of a box are covered by something nearer, and completes such a box.
//!
//! A car that passes behind another one is found with a smaller and smaller box: only the part in
//! sight. Its covered side then says nothing about where the car is, but its free side still does.

use crate::geometry::Rect;

/// A thing is nearer when it stands lower in the picture by this share of the other's height.
const LOWER: f32 = 0.08;
/// A side is covered when the nearer thing hides at least this share of its height. A person behind
/// a car is hidden up to the hip, so the sides of the box are still the person's own.
const HIDES: f32 = 0.6;
/// Boxes of things that touch may leave this much between them, as a share of the nearer box.
const SLACK: f32 = 0.08;

/// For each covered side: how far the hidden part could reach before it would show again.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Covered {
    left: Option<f32>,
    right: Option<f32>,
}

impl Covered {
    pub fn by<'a>(rect: &Rect, others: impl Iterator<Item = &'a Rect>) -> Self {
        let mut covered = Self::default();
        let (right, bottom) = (rect.x + rect.w, rect.y + rect.h);
        for other in others {
            let (other_right, other_bottom) = (other.x + other.w, other.y + other.h);
            let hidden = bottom.min(other_bottom) - rect.y.max(other.y);
            if other_bottom < bottom + LOWER * rect.h || hidden < HIDES * rect.h {
                continue;
            }
            let slack = SLACK * other.w;
            // Something that reaches past both sides has the box in front of it or above it.
            if other.x < rect.x && other_right < right && other_right + slack >= rect.x {
                covered.left = Some(covered.left.map_or(other.x, |limit: f32| limit.min(other.x)));
            }
            if other_right > right && other.x > rect.x && other.x - slack <= right {
                covered.right = Some(covered.right.map_or(other_right, |limit: f32| limit.max(other_right)));
            }
        }
        covered
    }

    /// The whole box of a thing that is usually `width` wide and shows only the part in `rect`.
    pub fn complete(&self, rect: &Rect, width: f32) -> Rect {
        let missing = width - rect.w;
        match (self.left, self.right) {
            (Some(limit), None) if missing > 0.0 => {
                let x = (rect.x - missing).max(limit).min(rect.x);
                Rect { x, w: rect.x + rect.w - x, ..*rect }
            }
            (None, Some(limit)) if missing > 0.0 => Rect { w: width.min(limit - rect.x).max(rect.w), ..*rect },
            _ => *rect,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A car in the far lane, and a nearer one a little lower in the picture.
    const FAR: Rect = Rect::new(0.40, 0.50, 0.20, 0.14);
    const NEAR: Rect = Rect::new(0.50, 0.50, 0.22, 0.18);

    fn covered(rect: &Rect, other: &Rect) -> Covered {
        Covered::by(rect, [*other].iter())
    }

    #[test]
    fn a_nearer_car_covers_the_side_it_reaches() {
        let part = Rect { w: 0.1, ..FAR };
        assert_eq!(covered(&part, &NEAR), Covered { left: None, right: Some(0.72) });
        let part = Rect { x: 0.71, w: 0.08, ..FAR };
        assert_eq!(covered(&part, &NEAR), Covered { left: Some(0.5), right: None });
    }

    #[test]
    fn the_nearer_car_itself_is_not_covered() {
        assert_eq!(covered(&NEAR, &FAR), Covered::default());
    }

    #[test]
    fn a_person_behind_a_car_keeps_both_sides() {
        let person = Rect::new(0.46, 0.2, 0.08, 0.44);
        assert_eq!(covered(&person, &NEAR), Covered::default());
        let small = Rect::new(0.55, 0.48, 0.05, 0.1);
        assert_eq!(covered(&small, &NEAR), Covered::default(), "seen above the car and not beside it");
    }

    #[test]
    fn completes_only_the_covered_side() {
        let part = Rect { w: 0.1, ..FAR };
        let whole = covered(&part, &NEAR).complete(&part, 0.2);
        assert!((whole.x - 0.4).abs() < 1e-6 && (whole.w - 0.2).abs() < 1e-6);

        let part = Rect { x: 0.70, w: 0.05, ..FAR };
        let whole = covered(&part, &NEAR).complete(&part, 0.2);
        assert!((whole.x - 0.55).abs() < 1e-6 && (whole.x + whole.w - 0.75).abs() < 1e-6);
    }

    #[test]
    fn the_hidden_part_never_reaches_past_what_hides_it() {
        let part = Rect { w: 0.1, ..FAR };
        let whole = covered(&part, &NEAR).complete(&part, 0.6);
        assert!((whole.x + whole.w - 0.72).abs() < 1e-6);
    }

    #[test]
    fn a_free_or_larger_box_stays_as_it_is() {
        assert_eq!(Covered::default().complete(&FAR, 0.5), FAR);
        assert_eq!(covered(&Rect { w: 0.1, ..FAR }, &NEAR).complete(&FAR, 0.1), FAR);
    }
}
