//! Boxes, points, lines and areas.
//!
//! Every position is a share of the picture: 0 to 1 from left to right and 0 to 1 from top to
//! bottom. A picture is wider than it is tall, so distances take the picture's `aspect`
//! (width / height) and come out as a share of the picture's height.

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Point {
    pub x: f32,
    pub y: f32,
}

impl Point {
    pub const fn new(x: f32, y: f32) -> Self {
        Self { x, y }
    }
}

impl From<[f32; 2]> for Point {
    fn from([x, y]: [f32; 2]) -> Self {
        Self { x, y }
    }
}

/// A box given by its top-left corner and its size.
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Rect {
    pub x: f32,
    pub y: f32,
    pub w: f32,
    pub h: f32,
}

impl Rect {
    pub const fn new(x: f32, y: f32, w: f32, h: f32) -> Self {
        Self { x, y, w, h }
    }

    pub fn from_center(cx: f32, cy: f32, w: f32, h: f32) -> Self {
        Self::new(cx - w / 2.0, cy - h / 2.0, w, h)
    }

    pub fn area(&self) -> f32 {
        self.w.max(0.0) * self.h.max(0.0)
    }

    pub fn center(&self) -> Point {
        Point::new(self.x + self.w / 2.0, self.y + self.h / 2.0)
    }

    /// Bottom centre: where a person or a car touches the ground.
    pub fn foot(&self) -> Point {
        Point::new(self.x + self.w / 2.0, self.y + self.h)
    }

    /// Shared area divided by the area both boxes cover together: 0 apart, 1 identical.
    pub fn iou(&self, other: &Rect) -> f32 {
        let w = (self.x + self.w).min(other.x + other.w) - self.x.max(other.x);
        let h = (self.y + self.h).min(other.y + other.h) - self.y.max(other.y);
        if w <= 0.0 || h <= 0.0 {
            return 0.0;
        }
        let shared = w * h;
        let total = self.area() + other.area() - shared;
        if total > 0.0 { shared / total } else { 0.0 }
    }

    /// The same box with a border added on each side, as a share of its own size.
    pub fn grown(&self, by: f32) -> Rect {
        Rect::new(self.x - self.w * by, self.y - self.h * by, self.w * (1.0 + 2.0 * by), self.h * (1.0 + 2.0 * by))
    }

    /// The box on the straight way to another one: this one at 0, the other one at 1.
    pub fn towards(&self, other: &Rect, share: f32) -> Rect {
        let between = |from: f32, to: f32| from + share * (to - from);
        Rect::new(between(self.x, other.x), between(self.y, other.y), between(self.w, other.w), between(self.h, other.h))
    }

    /// Space between two boxes, 0 when they touch or overlap.
    pub fn gap(&self, other: &Rect, aspect: f32) -> f32 {
        let dx = (other.x - (self.x + self.w)).max(self.x - (other.x + other.w)).max(0.0) * aspect;
        let dy = (other.y - (self.y + self.h)).max(self.y - (other.y + other.h)).max(0.0);
        dx.hypot(dy)
    }

    pub fn is_sane(&self) -> bool {
        self.x.is_finite() && self.y.is_finite() && self.w.is_finite() && self.h.is_finite() && self.w > 0.0 && self.h > 0.0
    }
}

/// How far `p` is from the endless line through `a` and `b`. The sign says on which side:
/// positive is the right-hand side for someone walking from `a` to `b`.
pub fn signed_distance(a: Point, b: Point, p: Point, aspect: f32) -> f32 {
    let (dx, dy) = ((b.x - a.x) * aspect, b.y - a.y);
    let (px, py) = ((p.x - a.x) * aspect, p.y - a.y);
    let length = dx.hypot(dy);
    if length > 0.0 { (dx * py - dy * px) / length } else { 0.0 }
}

/// How much room a box takes across the line through `a` and `b`: its width for an upright line,
/// its height for a level one.
pub fn size_across(a: Point, b: Point, rect: &Rect, aspect: f32) -> f32 {
    let (dx, dy) = ((b.x - a.x) * aspect, b.y - a.y);
    let length = dx.hypot(dy);
    if length > 0.0 { (dy.abs() * rect.w * aspect + dx.abs() * rect.h) / length } else { 0.0 }
}

/// Whether the path from `p` to `q` passes through the drawn line from `a` to `b`.
pub fn paths_cross(p: Point, q: Point, a: Point, b: Point) -> bool {
    let turn = |o: Point, u: Point, v: Point| (u.x - o.x) * (v.y - o.y) - (u.y - o.y) * (v.x - o.x);
    let (d1, d2) = (turn(a, b, p), turn(a, b, q));
    let (d3, d4) = (turn(p, q, a), turn(p, q, b));
    d1 * d2 <= 0.0 && d3 * d4 <= 0.0 && !(d1 == 0.0 && d2 == 0.0)
}

/// Whether `p` lies inside the area drawn by `corners`. Fewer than three corners hold nothing.
pub fn is_inside(corners: &[Point], p: Point) -> bool {
    if corners.len() < 3 {
        return false;
    }
    let mut inside = false;
    let mut previous = corners[corners.len() - 1];
    for &corner in corners {
        if (corner.y > p.y) != (previous.y > p.y) {
            let at = (previous.x - corner.x) * (p.y - corner.y) / (previous.y - corner.y) + corner.x;
            if p.x < at {
                inside = !inside;
            }
        }
        previous = corner;
    }
    inside
}

#[cfg(test)]
mod tests {
    use super::*;

    const WIDE: f32 = 16.0 / 9.0;

    #[test]
    fn size_across_follows_the_direction_of_the_line() {
        let rect = Rect::new(0.1, 0.1, 0.2, 0.1);
        let (upright, level) = ((Point::new(0.5, 0.0), Point::new(0.5, 1.0)), (Point::new(0.0, 0.5), Point::new(1.0, 0.5)));
        assert!((size_across(upright.0, upright.1, &rect, WIDE) - 0.2 * WIDE).abs() < 1e-6);
        assert!((size_across(level.0, level.1, &rect, WIDE) - 0.1).abs() < 1e-6);
    }

    #[test]
    fn overlap_of_equal_half_and_distant_boxes() {
        let a = Rect::new(0.0, 0.0, 0.2, 0.2);
        assert!((a.iou(&a) - 1.0).abs() < 1e-6);
        assert!((a.iou(&Rect::new(0.1, 0.0, 0.2, 0.2)) - 1.0 / 3.0).abs() < 1e-5);
        assert_eq!(a.iou(&Rect::new(0.5, 0.5, 0.2, 0.2)), 0.0);
    }

    #[test]
    fn a_box_on_the_way_to_another_one() {
        let (a, b) = (Rect::new(0.0, 0.2, 0.2, 0.4), Rect::new(0.4, 0.2, 0.4, 0.2));
        assert_eq!((a.towards(&b, 0.0), a.towards(&b, 1.0)), (a, b));
        let quarter = a.towards(&b, 0.25);
        assert!((quarter.x - 0.1).abs() < 1e-6 && (quarter.w - 0.25).abs() < 1e-6 && (quarter.h - 0.35).abs() < 1e-6);
    }

    #[test]
    fn a_box_without_size_never_overlaps() {
        let flat = Rect::new(0.1, 0.1, 0.0, 0.0);
        assert_eq!(flat.iou(&flat), 0.0);
        assert!(!flat.is_sane());
        assert!(!Rect::new(f32::NAN, 0.0, 0.1, 0.1).is_sane());
    }

    #[test]
    fn gap_is_measured_in_picture_heights() {
        let a = Rect::new(0.0, 0.0, 0.1, 0.1);
        assert!((a.gap(&Rect::new(0.2, 0.0, 0.1, 0.1), WIDE) - 0.1 * WIDE).abs() < 1e-6);
        assert!((a.gap(&Rect::new(0.0, 0.3, 0.1, 0.1), WIDE) - 0.2).abs() < 1e-6);
        assert_eq!(a.gap(&Rect::new(0.05, 0.05, 0.1, 0.1), WIDE), 0.0);
    }

    #[test]
    fn the_right_hand_side_is_positive() {
        let (a, b) = (Point::new(0.0, 0.5), Point::new(1.0, 0.5));
        assert!((signed_distance(a, b, Point::new(0.5, 0.7), WIDE) - 0.2).abs() < 1e-6);
        assert!((signed_distance(a, b, Point::new(0.5, 0.2), WIDE) + 0.3).abs() < 1e-6);
        assert_eq!(signed_distance(a, a, Point::new(0.5, 0.2), WIDE), 0.0);
    }

    #[test]
    fn a_path_must_go_through_the_drawn_part_of_the_line() {
        let (a, b) = (Point::new(0.2, 0.5), Point::new(0.8, 0.5));
        assert!(paths_cross(Point::new(0.5, 0.4), Point::new(0.5, 0.6), a, b));
        assert!(!paths_cross(Point::new(0.9, 0.4), Point::new(0.9, 0.6), a, b));
        assert!(!paths_cross(Point::new(0.5, 0.1), Point::new(0.5, 0.4), a, b));
        assert!(!paths_cross(Point::new(0.3, 0.5), Point::new(0.6, 0.5), a, b), "walking along the line is not crossing it");
    }

    #[test]
    fn inside_works_for_areas_with_a_notch() {
        let notch = [[0.0, 0.0], [1.0, 0.0], [1.0, 1.0], [0.5, 0.5], [0.0, 1.0]].map(Point::from);
        assert!(is_inside(&notch, Point::new(0.5, 0.2)));
        assert!(!is_inside(&notch, Point::new(0.5, 0.9)));
        assert!(!is_inside(&notch[..2], Point::new(0.5, 0.0)));
    }
}
