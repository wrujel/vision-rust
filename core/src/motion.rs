//! Smooth position and speed of one box, from noisy boxes that arrive at uneven moments.
//!
//! Each of the four numbers of a box (centre x, centre y, width, height) has its own small
//! Kalman filter that knows a value and how fast it changes. Time is in seconds of video, so the
//! result does not depend on how many frames a computer manages to analyse.

use crate::geometry::Rect;

/// How far off a detected edge usually is, as a share of the box.
const MEASURE_ERROR: f32 = 0.05;
/// How much a speed usually changes within a second, in box sizes per second.
const POSITION_AGILITY: f32 = 0.85;
const SIZE_AGILITY: f32 = 0.4;
/// While nothing confirms the box, its speed fades with this time constant in seconds.
const COAST_FADE: f32 = 0.5;

#[derive(Clone, Copy, Debug)]
struct Value {
    now: f32,
    speed: f32,
    // Uncertainty: of the value, shared, and of the speed.
    vv: f32,
    vs: f32,
    ss: f32,
}

impl Value {
    fn new(now: f32, scale: f32) -> Self {
        let error = (2.0 * MEASURE_ERROR * scale).powi(2);
        Self { now, speed: 0.0, vv: error, vs: 0.0, ss: (4.0 * scale).powi(2) }
    }

    /// Doubt grows evenly with time, so four looks a second and forty give the same picture.
    fn advance(&mut self, dt: f32, agility: f32, coasting: bool) {
        let q = agility * agility;
        self.now += dt * if coasting { self.sure_speed() } else { self.speed };
        self.vv += dt * (2.0 * self.vs + dt * self.ss) + q * dt.powi(3) / 3.0;
        self.vs += dt * self.ss + q * dt * dt / 2.0;
        self.ss += q * dt;
    }

    /// The part of the speed to count on when nothing confirms it. A speed no larger than its own
    /// uncertainty is mostly the trembling of the boxes, and a still thing must not wander off.
    fn sure_speed(&self) -> f32 {
        let square = self.speed * self.speed;
        if square > 0.0 { self.speed * square / (square + self.ss) } else { 0.0 }
    }

    fn correct(&mut self, measured: f32, error: f32) {
        let total = self.vv + error * error;
        if total <= 0.0 {
            self.now = measured;
            return;
        }
        let (gain, speed_gain) = (self.vv / total, self.vs / total);
        let miss = measured - self.now;
        self.now += gain * miss;
        self.speed += speed_gain * miss;
        self.ss -= speed_gain * self.vs;
        self.vs *= 1.0 - gain;
        self.vv *= 1.0 - gain;
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Motion {
    cx: Value,
    cy: Value,
    w: Value,
    h: Value,
}

impl Motion {
    pub fn new(rect: &Rect) -> Self {
        let c = rect.center();
        Self { cx: Value::new(c.x, rect.w), cy: Value::new(c.y, rect.h), w: Value::new(rect.w, rect.w), h: Value::new(rect.h, rect.h) }
    }

    /// Moves the box forward in time. `coasting` means nothing confirmed it since the last call.
    pub fn advance(&mut self, dt: f32, coasting: bool) {
        if dt <= 0.0 {
            return;
        }
        let (w, h) = (self.w.now.max(1e-4), self.h.now.max(1e-4));
        self.cx.advance(dt, POSITION_AGILITY * w, coasting);
        self.cy.advance(dt, POSITION_AGILITY * h, coasting);
        self.w.advance(dt, SIZE_AGILITY * w, coasting);
        self.h.advance(dt, SIZE_AGILITY * h, coasting);
        if coasting {
            let keep = (-dt / COAST_FADE).exp();
            for value in [&mut self.cx, &mut self.cy] {
                value.speed *= keep;
            }
            self.w.speed = 0.0;
            self.h.speed = 0.0;
        }
        self.w.now = self.w.now.max(1e-4);
        self.h.now = self.h.now.max(1e-4);
    }

    pub fn correct(&mut self, rect: &Rect) {
        let c = rect.center();
        self.cx.correct(c.x, MEASURE_ERROR * rect.w);
        self.cy.correct(c.y, MEASURE_ERROR * rect.h);
        self.w.correct(rect.w, 2.0 * MEASURE_ERROR * rect.w);
        self.h.correct(rect.h, 2.0 * MEASURE_ERROR * rect.h);
    }

    pub fn rect(&self) -> Rect {
        Rect::from_center(self.cx.now, self.cy.now, self.w.now.max(1e-4), self.h.now.max(1e-4))
    }

    /// Where the box should be `ahead` seconds from now, without changing anything.
    pub fn glimpse(&self, ahead: f32) -> Rect {
        let ahead = ahead.max(0.0);
        let at = |value: &Value| value.now + ahead * value.sure_speed();
        Rect::from_center(at(&self.cx), at(&self.cy), at(&self.w).max(1e-4), at(&self.h).max(1e-4))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A box that moves to the right by `speed` picture widths a second.
    fn walk(motion: &mut Motion, start: f32, speed: f32, seconds: f32, fps: f32) -> f32 {
        let frames = (seconds * fps) as usize;
        let mut x = start;
        for _ in 0..frames {
            x += speed / fps;
            motion.advance(1.0 / fps, false);
            motion.correct(&Rect::new(x, 0.4, 0.1, 0.2));
        }
        x
    }

    #[test]
    fn learns_the_speed_and_keeps_up() {
        for fps in [5.0, 12.0, 30.0, 60.0] {
            let mut motion = Motion::new(&Rect::new(0.1, 0.4, 0.1, 0.2));
            let x = walk(&mut motion, 0.1, 0.25, 2.0, fps);
            assert!((motion.rect().x - x).abs() < 0.01, "lags at {fps} frames a second");
            let ahead = motion.glimpse(0.2).x - motion.rect().x;
            assert!((ahead - 0.05).abs() < 0.012, "speed is off at {fps} frames a second: {ahead}");
        }
    }

    #[test]
    fn a_still_box_stops_shaking() {
        let mut motion = Motion::new(&Rect::new(0.4, 0.4, 0.1, 0.2));
        let (mut lowest, mut highest) = (f32::MAX, f32::MIN);
        for i in 0..90 {
            let shake = if i % 2 == 0 { 0.004 } else { -0.004 };
            motion.advance(1.0 / 30.0, false);
            motion.correct(&Rect::new(0.4 + shake, 0.4, 0.1, 0.2));
            if i > 30 {
                lowest = lowest.min(motion.rect().x);
                highest = highest.max(motion.rect().x);
            }
        }
        assert!(highest - lowest < 0.005, "still shakes by {}", highest - lowest);
    }

    #[test]
    fn a_still_box_seen_a_few_times_a_second_does_not_wander_off() {
        let mut motion = Motion::new(&Rect::new(0.4, 0.4, 0.02, 0.065));
        for shake in [0.003, -0.002, 0.003, 0.003, -0.003, -0.003, 0.002, 0.003, -0.003, 0.003] {
            motion.advance(0.25, false);
            motion.correct(&Rect::new(0.4, 0.4 + shake, 0.02, 0.065));
        }
        let later = motion.glimpse(0.8).y;
        assert!((later - 0.4).abs() < 0.01, "moved by {}", later - 0.4);
    }

    #[test]
    fn slows_down_when_nothing_confirms_it() {
        let mut motion = Motion::new(&Rect::new(0.1, 0.4, 0.1, 0.2));
        walk(&mut motion, 0.1, 0.3, 1.0, 30.0);
        let before = motion.rect().x;
        for _ in 0..60 {
            motion.advance(1.0 / 30.0, true);
        }
        let drift = motion.rect().x - before;
        assert!(drift > 0.05 && drift < 0.2, "drifted {drift}");
    }

    #[test]
    fn standing_time_changes_nothing() {
        let mut motion = Motion::new(&Rect::new(0.1, 0.4, 0.1, 0.2));
        motion.advance(0.0, false);
        motion.advance(-1.0, true);
        assert!((motion.rect().x - 0.1).abs() < 1e-6);
    }
}
