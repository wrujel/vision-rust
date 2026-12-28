//! Best one-to-one pairing between two groups (the Hungarian method).

/// Pairs every row with at most one column so that the total cost is lowest. A row and a column
/// that both stay alone cost `alone` together, so one very good pair beats two poor ones, and no
/// pair above that price is ever made. `cost(row, column)` returns `None` for a pair that must
/// not happen. The answer holds the chosen column for each row.
pub fn pair_up(rows: usize, columns: usize, alone: f32, cost: impl Fn(usize, usize) -> Option<f32>) -> Vec<Option<usize>> {
    if rows == 0 || columns == 0 {
        return vec![None; rows];
    }
    let alone = f64::from(alone);
    let price = |r: usize, c: usize| cost(r, c).map_or(alone, |cost| f64::from(cost).min(alone));
    if rows <= columns {
        solve(rows, columns, alone, price)
    } else {
        let mut by_row = vec![None; rows];
        for (column, row) in solve(columns, rows, alone, |c, r| price(r, c)).into_iter().enumerate() {
            if let Some(row) = row {
                by_row[row] = Some(column);
            }
        }
        by_row
    }
}

/// Shortest augmenting paths with potentials. Needs `rows <= columns`. Index 0 is a helper slot.
fn solve(rows: usize, columns: usize, alone: f64, price: impl Fn(usize, usize) -> f64) -> Vec<Option<usize>> {
    let mut row_potential = vec![0.0_f64; rows + 1];
    let mut column_potential = vec![0.0_f64; columns + 1];
    let mut owner = vec![0_usize; columns + 1];
    let mut came_from = vec![0_usize; columns + 1];

    for row in 1..=rows {
        owner[0] = row;
        let mut at = 0;
        let mut best = vec![f64::INFINITY; columns + 1];
        let mut done = vec![false; columns + 1];
        loop {
            done[at] = true;
            let current = owner[at];
            let (mut step, mut next) = (f64::INFINITY, 0);
            for column in 1..=columns {
                if done[column] {
                    continue;
                }
                let reduced = price(current - 1, column - 1) - row_potential[current] - column_potential[column];
                if reduced < best[column] {
                    best[column] = reduced;
                    came_from[column] = at;
                }
                if best[column] < step {
                    step = best[column];
                    next = column;
                }
            }
            for column in 0..=columns {
                if done[column] {
                    row_potential[owner[column]] += step;
                    column_potential[column] -= step;
                } else {
                    best[column] -= step;
                }
            }
            at = next;
            if owner[at] == 0 {
                break;
            }
        }
        while at != 0 {
            let previous = came_from[at];
            owner[at] = owner[previous];
            at = previous;
        }
    }

    let mut chosen = vec![None; rows];
    for (column, &row) in owner.iter().enumerate().skip(1) {
        if row > 0 && price(row - 1, column - 1) < alone {
            chosen[row - 1] = Some(column - 1);
        }
    }
    chosen
}

#[cfg(test)]
mod tests {
    use super::*;

    fn table(cells: &[&[f32]]) -> Vec<Option<usize>> {
        let columns = cells.first().map_or(0, |row| row.len());
        pair_up(cells.len(), columns, 1.0, |r, c| (cells[r][c] < 1.0).then_some(cells[r][c]))
    }

    #[test]
    fn one_very_good_pair_beats_two_poor_ones() {
        // A car hidden behind another comes out again: the nearer car keeps its own box.
        assert_eq!(table(&[&[0.05, 0.7], &[0.6, 1.0]]), vec![Some(0), None]);
        assert_eq!(table(&[&[0.3, 0.7], &[0.4, 1.0]]), vec![Some(1), Some(0)], "two fair pairs are still worth it");
    }

    #[test]
    fn picks_the_lowest_total_and_not_the_first_best_pair() {
        // Taking the 0.1 first would force the 0.9; the best total is 0.2 + 0.3.
        assert_eq!(table(&[&[0.1, 0.2], &[0.3, 0.9]]), vec![Some(1), Some(0)]);
    }

    #[test]
    fn forbidden_pairs_stay_apart() {
        assert_eq!(table(&[&[1.0, 1.0], &[0.2, 1.0]]), vec![None, Some(0)]);
    }

    #[test]
    fn works_with_more_rows_than_columns_and_the_reverse() {
        assert_eq!(table(&[&[0.5], &[0.1], &[0.4]]), vec![None, Some(0), None]);
        assert_eq!(table(&[&[0.5, 0.1, 0.4]]), vec![Some(1)]);
    }

    #[test]
    fn empty_groups_pair_nothing() {
        assert_eq!(pair_up(0, 3, 1.0, |_, _| Some(0.0)), Vec::<Option<usize>>::new());
        assert_eq!(pair_up(2, 0, 1.0, |_, _| Some(0.0)), vec![None, None]);
    }

    /// Compares against trying every order, on small tables with repeatable pseudo-random costs.
    #[test]
    fn matches_a_brute_force_search() {
        fn best(cells: &[Vec<f32>], row: usize, used: &mut Vec<bool>) -> f32 {
            if row == cells.len() {
                return 0.0;
            }
            let mut lowest = f32::INFINITY;
            for column in 0..used.len() {
                if !used[column] {
                    used[column] = true;
                    lowest = lowest.min(cells[row][column] + best(cells, row + 1, used));
                    used[column] = false;
                }
            }
            lowest
        }
        let mut seed = 7_u32;
        let mut random = || {
            seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
            (seed >> 16) as f32 / 65_536.0 * 0.99
        };
        for size in 1..=6 {
            for _ in 0..25 {
                let cells: Vec<Vec<f32>> = (0..size).map(|_| (0..size + 1).map(|_| random()).collect()).collect();
                let picked = pair_up(size, size + 1, 100.0, |r, c| Some(cells[r][c]));
                let total: f32 = picked.iter().enumerate().map(|(r, c)| cells[r][c.expect("every row fits")]).sum();
                assert!((total - best(&cells, 0, &mut vec![false; size + 1])).abs() < 1e-4);
            }
        }
    }
}
