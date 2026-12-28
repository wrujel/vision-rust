//! Reads the raw answer of a DETR-style detector such as RF-DETR.

use crate::{geometry::Rect, tracker::Detection};

/// The model gives a fixed number of guesses. Each has one score per name (before the sigmoid)
/// and a box as centre and size. The place of a score is the name's number: RF-DETR uses the
/// original COCO numbers, which run to 90 and have gaps.
pub fn read(scores: &[f32], boxes: &[f32], names: usize, least: f32) -> Vec<Detection> {
    if names == 0 {
        return Vec::new();
    }
    // Comparing before the sigmoid avoids computing it for thousands of hopeless guesses.
    let least_raw = (least / (1.0 - least)).ln();
    scores
        .chunks_exact(names)
        .zip(boxes.as_chunks::<4>().0)
        .filter_map(|(scores, place)| {
            let (label, raw) = scores.iter().enumerate().fold((0, f32::MIN), |best, (i, &raw)| if raw > best.1 { (i, raw) } else { best });
            if raw < least_raw {
                return None;
            }
            let rect = inside_picture(place[0], place[1], place[2], place[3]);
            let label = u16::try_from(label).ok()?;
            rect.is_sane().then(|| Detection { rect, score: 1.0 / (1.0 + (-raw).exp()), label })
        })
        .collect()
}

fn inside_picture(cx: f32, cy: f32, w: f32, h: f32) -> Rect {
    let (left, right) = ((cx - w / 2.0).clamp(0.0, 1.0), (cx + w / 2.0).clamp(0.0, 1.0));
    let (upper, lower) = ((cy - h / 2.0).clamp(0.0, 1.0), (cy + h / 2.0).clamp(0.0, 1.0));
    Rect::new(left, upper, right - left, lower - upper)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_the_best_name_of_each_guess_and_skips_doubtful_ones() {
        let scores = [-3.0, 2.0, 0.0, -4.0, -5.0, -6.0];
        let boxes = [0.5, 0.5, 0.2, 0.4, 0.1, 0.1, 0.1, 0.1];
        let found = read(&scores, &boxes, 3, 0.2);
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].label, 1);
        assert!((found[0].score - 0.880_797).abs() < 1e-5);
        assert!((found[0].rect.x - 0.4).abs() < 1e-6 && (found[0].rect.y - 0.3).abs() < 1e-6);
    }

    #[test]
    fn cuts_boxes_at_the_edge_of_the_picture() {
        let found = read(&[3.0], &[0.0, 0.5, 0.4, 0.4], 1, 0.5);
        assert_eq!((found[0].rect.x, found[0].rect.w), (0.0, 0.2));
    }

    #[test]
    fn survives_broken_answers() {
        assert!(read(&[f32::NAN; 6], &[0.5; 8], 3, 0.2).is_empty());
        assert!(read(&[5.0], &[f32::NAN; 4], 1, 0.2).is_empty());
        assert!(read(&[], &[], 0, 0.2).is_empty());
    }
}
