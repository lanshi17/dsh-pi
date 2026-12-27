//! The Rust port of `src/shared/diff/lines.ts`.
//!
//! Fresh port of the line-diff algorithm the original `diff` package runs for
//! `diffLines(old, new, options)` with only `maxEditLength` set: Myers search
//! over line tokens, merged component runs, and the original's tie-breaking
//! and edit-budget cut-off. Tokens borrow the input text and compare by
//! interned id, keeping the path search independent of line lengths.

#![forbid(unsafe_code)]

use serde_json::Value;
use std::collections::HashMap;

#[derive(Clone, Copy)]
struct Path {
    old_pos: i64,
    last: Option<usize>,
}

#[derive(Clone, Copy)]
struct Component {
    count: i64,
    added: bool,
    removed: bool,
    prev: Option<usize>,
}

fn tokenize(value: &str) -> Vec<&str> {
    let bytes = value.as_bytes();
    let mut tokens = Vec::new();
    let mut start = 0usize;
    let mut index = 0usize;
    while index < bytes.len() {
        let separator = if bytes[index] == b'\n' {
            1
        } else if bytes[index] == b'\r' && bytes.get(index + 1) == Some(&b'\n') {
            2
        } else {
            0
        };
        if separator > 0 {
            index += separator;
            tokens.push(&value[start..index]);
            start = index;
        } else {
            index += 1;
        }
    }
    if start < value.len() {
        tokens.push(&value[start..]);
    }
    tokens
}

fn assign_ids<'a>(tokens: &[&'a str], ids: &mut HashMap<&'a str, u32>, next: &mut u32) -> Vec<u32> {
    tokens
        .iter()
        .map(|token| {
            *ids.entry(token).or_insert_with(|| {
                let id = *next;
                *next += 1;
                id
            })
        })
        .collect()
}

fn intern<'a>(old_tokens: &[&'a str], new_tokens: &[&'a str]) -> (Vec<u32>, Vec<u32>) {
    let mut ids: HashMap<&'a str, u32> =
        HashMap::with_capacity(old_tokens.len() + new_tokens.len());
    let mut next = 0u32;
    let old_ids = assign_ids(old_tokens, &mut ids, &mut next);
    let new_ids = assign_ids(new_tokens, &mut ids, &mut next);
    (old_ids, new_ids)
}

fn add_component(
    components: &mut Vec<Component>,
    previous: Option<usize>,
    added: bool,
    removed: bool,
) -> Option<usize> {
    if let Some(last) = previous {
        let component = components[last];
        if component.added == added && component.removed == removed {
            components.push(Component {
                count: component.count + 1,
                added,
                removed,
                prev: component.prev,
            });
            return Some(components.len() - 1);
        }
    }
    components.push(Component {
        count: 1,
        added,
        removed,
        prev: previous,
    });
    Some(components.len() - 1)
}

fn add_to_path(
    components: &mut Vec<Component>,
    path: Path,
    added: bool,
    removed: bool,
    old_pos_increment: i64,
) -> Path {
    let last = add_component(components, path.last, added, removed);
    Path {
        old_pos: path.old_pos + old_pos_increment,
        last,
    }
}

fn extract_common(
    components: &mut Vec<Component>,
    path: &mut Path,
    new_ids: &[u32],
    old_ids: &[u32],
    diagonal_path: i64,
) -> i64 {
    let old_len = old_ids.len() as i64;
    let new_len = new_ids.len() as i64;
    let mut old_pos = path.old_pos;
    let mut new_pos = old_pos - diagonal_path;
    let mut common_count: i64 = 0;
    while new_pos + 1 < new_len
        && old_pos + 1 < old_len
        && old_ids[(old_pos + 1) as usize] == new_ids[(new_pos + 1) as usize]
    {
        new_pos += 1;
        old_pos += 1;
        common_count += 1;
    }
    if common_count > 0 {
        let previous = path.last;
        components.push(Component {
            count: common_count,
            added: false,
            removed: false,
            prev: previous,
        });
        path.last = Some(components.len() - 1);
    }
    path.old_pos = old_pos;
    new_pos
}

fn join_tokens(tokens: &[&str], start: usize, count: usize) -> Option<String> {
    let end = start.checked_add(count)?;
    let slice = tokens.get(start..end)?;
    let mut value = String::with_capacity(slice.iter().map(|token| token.len()).sum());
    for token in slice {
        value.push_str(token);
    }
    Some(value)
}

fn build_runs(
    components: &[Component],
    last: Option<usize>,
    new_tokens: &[&str],
    old_tokens: &[&str],
) -> Result<Vec<Value>, String> {
    let mut chain: Vec<usize> = Vec::new();
    let mut current = last;
    while let Some(index) = current {
        chain.push(index);
        current = components[index].prev;
    }
    chain.reverse();
    let mut new_pos: i64 = 0;
    let mut old_pos: i64 = 0;
    let mut runs: Vec<Value> = Vec::new();
    for index in chain {
        let component = components[index];
        let count = component.count as usize;
        let (op, value) = if !component.removed {
            let value = join_tokens(new_tokens, new_pos as usize, count)
                .ok_or_else(|| "RangeError: diff run exceeds new tokens".to_string())?;
            new_pos += component.count;
            if !component.added {
                old_pos += component.count;
            }
            (if component.added { "added" } else { "equal" }, value)
        } else {
            let value = join_tokens(old_tokens, old_pos as usize, count)
                .ok_or_else(|| "RangeError: diff run exceeds old tokens".to_string())?;
            old_pos += component.count;
            ("removed", value)
        };
        runs.push(serde_json::json!({ "op": op, "value": value }));
    }
    Ok(runs)
}

/// Port of `diffLineRuns` (`src/shared/diff/lines.ts:24`).
pub fn diff_line_runs(
    old_text: String,
    new_text: String,
    max_edit_length: Option<f64>,
) -> Result<Option<Vec<serde_json::Value>>, String> {
    let old_tokens = tokenize(&old_text);
    let new_tokens = tokenize(&new_text);
    let (old_ids, new_ids) = intern(&old_tokens, &new_tokens);
    let old_len = old_tokens.len() as i64;
    let new_len = new_tokens.len() as i64;
    let total = old_len + new_len;
    let max_edit_length = match max_edit_length {
        None => total as f64,
        Some(value) => {
            if value.is_nan() {
                f64::NAN
            } else {
                (total as f64).min(value)
            }
        }
    };

    let mut components: Vec<Component> = Vec::new();
    let capacity = (total + 1).max(0) as usize;
    let offset = capacity + 1;
    let best_len = capacity * 2 + 3;
    let mut best: Vec<Option<Path>> = vec![None; best_len];
    let index = |diagonal: i64| -> Option<usize> {
        let shifted = diagonal.checked_add(offset as i64)?;
        if shifted < 0 || shifted as usize >= best_len {
            None
        } else {
            Some(shifted as usize)
        }
    };

    let mut seed = Path {
        old_pos: -1,
        last: None,
    };
    let new_pos = extract_common(&mut components, &mut seed, &new_ids, &old_ids, 0);
    best[index(0).ok_or_else(|| "RangeError: diff diagonal out of range".to_string())?] =
        Some(seed);
    if seed.old_pos + 1 >= old_len && new_pos + 1 >= new_len {
        return build_runs(&components, seed.last, &new_tokens, &old_tokens).map(Some);
    }

    let mut min_diagonal: i64 = i64::MIN;
    let mut max_diagonal: i64 = i64::MAX;
    let mut edit_length: f64 = 1.0;
    while edit_length <= max_edit_length {
        let depth = edit_length as i64;
        let start = min_diagonal.max(-depth);
        let end = max_diagonal.min(depth);
        let mut diagonal = start;
        while diagonal <= end {
            let remove_slot = index(diagonal - 1);
            let add_slot = index(diagonal + 1);
            let remove_path = remove_slot.and_then(|slot| best[slot]);
            let add_path = add_slot.and_then(|slot| best[slot]);
            if let Some(slot) = remove_path.and(remove_slot) {
                best[slot] = None;
            }
            let can_add = match add_path {
                Some(add) => {
                    let add_new_pos = add.old_pos - diagonal;
                    0 <= add_new_pos && add_new_pos < new_len
                }
                None => false,
            };
            let can_remove = match remove_path {
                Some(remove) => remove.old_pos + 1 < old_len,
                None => false,
            };
            if !can_add && !can_remove {
                if let Some(slot) = index(diagonal) {
                    best[slot] = None;
                }
                diagonal += 2;
                continue;
            }
            let mut base_path = if !can_remove
                || (can_add
                    && match (remove_path, add_path) {
                        (Some(remove), Some(add)) => remove.old_pos < add.old_pos,
                        _ => false,
                    }) {
                let add = add_path.ok_or_else(|| "Error: diff add path missing".to_string())?;
                add_to_path(&mut components, add, true, false, 0)
            } else {
                let remove =
                    remove_path.ok_or_else(|| "Error: diff remove path missing".to_string())?;
                add_to_path(&mut components, remove, false, true, 1)
            };
            let new_pos = extract_common(
                &mut components,
                &mut base_path,
                &new_ids,
                &old_ids,
                diagonal,
            );
            if base_path.old_pos + 1 >= old_len && new_pos + 1 >= new_len {
                return build_runs(&components, base_path.last, &new_tokens, &old_tokens).map(Some);
            }
            if let Some(slot) = index(diagonal) {
                best[slot] = Some(base_path);
            }
            if base_path.old_pos + 1 >= old_len {
                max_diagonal = max_diagonal.min(diagonal - 1);
            }
            if new_pos + 1 >= new_len {
                min_diagonal = min_diagonal.max(diagonal + 1);
            }
            diagonal += 2;
        }
        edit_length += 1.0;
    }
    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::diff_line_runs;
    use serde_json::json;

    fn run(old: &str, new: &str, max: Option<f64>) -> Option<Vec<serde_json::Value>> {
        diff_line_runs(old.to_string(), new.to_string(), max).expect("diff succeeds")
    }

    #[test]
    fn identical_text_is_one_equal_run_even_with_zero_budget() {
        assert_eq!(
            run("a\nb\n", "a\nb\n", Some(0.0)),
            Some(vec![json!({ "op": "equal", "value": "a\nb\n" })])
        );
        assert_eq!(run("", "", None), Some(Vec::new()));
    }

    #[test]
    fn replaces_a_line_with_removed_before_added() {
        assert_eq!(
            run("a\nb\nc\n", "a\nB\nc\n", None),
            Some(vec![
                json!({ "op": "equal", "value": "a\n" }),
                json!({ "op": "removed", "value": "b\n" }),
                json!({ "op": "added", "value": "B\n" }),
                json!({ "op": "equal", "value": "c\n" }),
            ])
        );
    }

    #[test]
    fn budget_exceeded_returns_none_until_enough_edits() {
        assert_eq!(run("a\nb\nc\n", "a\nB\nC\n", Some(3.0)), None);
        assert_eq!(
            run("a\nb\nc\n", "a\nB\nC\n", Some(4.0)),
            Some(vec![
                json!({ "op": "equal", "value": "a\n" }),
                json!({ "op": "removed", "value": "b\nc\n" }),
                json!({ "op": "added", "value": "B\nC\n" }),
            ])
        );
    }

    #[test]
    fn missing_final_newline_is_a_line_change() {
        assert_eq!(
            run("a\nb", "a\nb\n", None),
            Some(vec![
                json!({ "op": "equal", "value": "a\n" }),
                json!({ "op": "removed", "value": "b" }),
                json!({ "op": "added", "value": "b\n" }),
            ])
        );
    }

    #[test]
    fn crlf_and_unicode_tokens_stay_whole() {
        assert_eq!(
            run("a\r\nb\r\n", "a\r\nb\r\n", None),
            Some(vec![json!({ "op": "equal", "value": "a\r\nb\r\n" })])
        );
        assert_eq!(
            run("你好\n", "你好\n世界\n", None),
            Some(vec![
                json!({ "op": "equal", "value": "你好\n" }),
                json!({ "op": "added", "value": "世界\n" }),
            ])
        );
    }
}
