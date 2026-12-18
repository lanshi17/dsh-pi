use std::{cmp::Ordering, collections::BinaryHeap, path::Path};

use napi::bindgen_prelude::*;
use napi_derive::napi;

/// A single match in fuzzy find results.
#[napi(object)]
pub struct FuzzyFindMatch {
	/// Relative path from the search root (uses `/` separators).
	pub path:         String,
	/// Whether this entry is a directory.
	pub is_directory: bool,
	/// Match quality score (higher is better).
	pub score:        u32,
}

/// Result of fuzzy file path search.
#[napi(object)]
pub struct FuzzyFindResult {
	/// Matched entries (up to `maxResults`).
	pub matches:       Vec<FuzzyFindMatch>,
	/// Total number of matches found (may exceed `matches.len()`).
	pub total_matches: u32,
}

fn normalize_fuzzy_text(value: &str) -> String {
	value
		.chars()
		.filter(|ch| !ch.is_whitespace() && !matches!(ch, '/' | '\\' | '.' | '_' | '-'))
		.flat_map(|ch| ch.to_lowercase())
		.collect()
}

fn fuzzy_subsequence_score(query_chars: &[char], target: &str) -> u32 {
	if query_chars.is_empty() {
		return 1;
	}
	let mut query_index = 0usize;
	let mut gaps = 0u32;
	let mut last_match_index: Option<usize> = None;
	for (target_index, target_ch) in target.chars().enumerate() {
		if query_index >= query_chars.len() {
			break;
		}
		if query_chars[query_index] == target_ch {
			if let Some(last_index) = last_match_index
				&& target_index > last_index + 1
			{
				gaps = gaps.saturating_add(1);
			}
			last_match_index = Some(target_index);
			query_index += 1;
		}
	}
	if query_index != query_chars.len() {
		return 0;
	}
	let gap_penalty = gaps.saturating_mul(5);
	40u32.saturating_sub(gap_penalty).max(1)
}

fn score_fuzzy_path(
	path: &str,
	is_directory: bool,
	query_lower: &str,
	normalized_query: &str,
	query_chars: &[char],
) -> u32 {
	if query_lower.is_empty() {
		return if is_directory { 11 } else { 1 };
	}

	// Match against the full relative path only when the user typed a path-style
	// query (contains '/'). Plain queries should match by basename only, otherwise
	// '@plan' surfaces every file whose ancestor directories contain 'plan'.
	let query_has_slash = query_lower.contains('/');

	let file_name = Path::new(path)
		.file_name()
		.and_then(|name| name.to_str())
		.unwrap_or(path);
	let lower_file_name = file_name.to_lowercase();

	let mut score = if lower_file_name == query_lower {
		120
	} else if lower_file_name.starts_with(query_lower) {
		100
	} else if lower_file_name.contains(query_lower) {
		80
	} else if !query_has_slash {
		let normalized_file_name = normalize_fuzzy_text(file_name);
		let file_name_fuzzy = fuzzy_subsequence_score(query_chars, &normalized_file_name);
		if file_name_fuzzy > 0 {
			50 + file_name_fuzzy
		} else {
			0
		}
	} else {
		let lower_path = path.to_lowercase();
		if lower_path.contains(query_lower) {
			60
		} else {
			let normalized_file_name = normalize_fuzzy_text(file_name);
			let file_name_fuzzy = fuzzy_subsequence_score(query_chars, &normalized_file_name);
			if file_name_fuzzy > 0 {
				50 + file_name_fuzzy
			} else {
				let normalized_path = normalize_fuzzy_text(path);
				let path_fuzzy = if normalized_path == normalized_query {
					40
				} else {
					fuzzy_subsequence_score(query_chars, &normalized_path)
				};
				if path_fuzzy > 0 { 30 + path_fuzzy } else { 0 }
			}
		}
	};

	if is_directory && score > 0 {
		score += 10;
	}

	score
}

/// Directory depth of a relative match path (trailing slash ignored).
/// Used as a sort tie-break so equally scored matches surface shallow paths
/// first — `@scripts` should rank cwd-root `scripts/` above
/// `packages/*/scripts/`.
fn path_depth(path: &str) -> usize {
	path.trim_end_matches('/').matches('/').count()
}

/// A scored match carrying its precomputed depth, ordered worst-first.
///
/// The ordering is the exact inverse of the final result comparator (score
/// descending, then `path_depth` ascending, then `path` ascending), so the
/// greatest element of a `BinaryHeap<RankedMatch>` is the candidate that must
/// be evicted first, and `into_sorted_vec` yields the final best-first order.
struct RankedMatch {
	depth: usize,
	entry: FuzzyFindMatch,
}

impl RankedMatch {
	fn new(entry: FuzzyFindMatch) -> Self {
		let depth = path_depth(&entry.path);
		Self { depth, entry }
	}
}

impl Ord for RankedMatch {
	fn cmp(&self, other: &Self) -> Ordering {
		other
			.entry
			.score
			.cmp(&self.entry.score)
			.then_with(|| self.depth.cmp(&other.depth))
			.then_with(|| self.entry.path.cmp(&other.entry.path))
	}
}

impl PartialOrd for RankedMatch {
	fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
		Some(self.cmp(other))
	}
}

impl PartialEq for RankedMatch {
	fn eq(&self, other: &Self) -> bool {
		self.cmp(other) == Ordering::Equal
	}
}

impl Eq for RankedMatch {}

/// Bounded collector retaining at most `capacity` best matches while counting
/// every hit, so `totalMatches` stays exact even when it exceeds `maxResults`.
struct TopMatches {
	capacity: usize,
	total:    u64,
	heap:     BinaryHeap<RankedMatch>,
}

impl TopMatches {
	fn new(capacity: usize) -> Self {
		Self { capacity, total: 0, heap: BinaryHeap::with_capacity(capacity.min(256)) }
	}

	fn push(&mut self, entry: FuzzyFindMatch) {
		self.total = self.total.saturating_add(1);
		if self.capacity == 0 {
			return;
		}
		let candidate = RankedMatch::new(entry);
		if self.heap.len() < self.capacity {
			self.heap.push(candidate);
			return;
		}
		// The root is the worst retained candidate; replace it only when the new
		// candidate outranks it under the final comparator.
		if self.heap.peek().is_some_and(|worst| candidate < *worst) {
			self.heap.pop();
			self.heap.push(candidate);
		}
	}

	/// Exact number of scoring hits, clamped to the `u32` wire type.
	const fn total_matches(&self) -> u32 {
		crate::utils::clamp_u32(self.total)
	}

	/// Retained matches ordered by score descending, then shallower paths, then
	/// path ascending.
	fn into_sorted_matches(self) -> Vec<FuzzyFindMatch> {
		self
			.heap
			.into_sorted_vec()
			.into_iter()
			.map(|ranked| ranked.entry)
			.collect()
	}
}

/// The autocomplete provider only needs bounded, gitignore-aware file discovery.
/// Run the walk on Node's worker pool, never on the terminal input thread.
#[napi(object)]
pub struct FuzzyFindOptions {
    pub path: String,
    pub query: String,
    pub hidden: Option<bool>,
    pub gitignore: Option<bool>,
    pub max_results: Option<u32>,
}

pub struct Search(FuzzyFindOptions);

impl napi::Task for Search {
    type Output = FuzzyFindResult;
    type JsValue = FuzzyFindResult;

    fn compute(&mut self) -> Result<Self::Output> {
        let options = &self.0;
        let root = Path::new(&options.path);
        let query = options.query.trim().to_lowercase();
        let normalized = normalize_fuzzy_text(&query);
        let chars: Vec<char> = normalized.chars().collect();
        let limit = options.max_results.unwrap_or(100) as usize;
        if limit == 0 || (!query.is_empty() && normalized.is_empty()) {
            return Ok(FuzzyFindResult { matches: vec![], total_matches: 0 });
        }
        let mut top = TopMatches::new(limit);
        let walk = ignore::WalkBuilder::new(root)
            .standard_filters(options.gitignore.unwrap_or(true))
            .hidden(!options.hidden.unwrap_or(false))
            .follow_links(true)
            .filter_entry(|entry| entry.file_name() != ".git" && entry.file_name() != "node_modules")
            .build();
        for entry in walk.flatten() {
            if entry.depth() == 0 { continue; }
            let Some(kind) = entry.file_type() else { continue };
            if !kind.is_dir() && !kind.is_file() { continue; }
            let Ok(relative) = entry.path().strip_prefix(root) else { continue };
            let mut path = relative.to_string_lossy().into_owned();
            if cfg!(windows) { path = path.replace('\\', "/"); }
            let is_directory = kind.is_dir();
            let score = score_fuzzy_path(&path, is_directory, &query, &normalized, &chars);
            if score == 0 { continue; }
            if is_directory { path.push('/'); }
            top.push(FuzzyFindMatch { path, is_directory, score });
        }
        Ok(FuzzyFindResult { total_matches: top.total_matches(), matches: top.into_sorted_matches() })
    }

    fn resolve(&mut self, _: Env, result: Self::Output) -> Result<Self::JsValue> {
        Ok(result)
    }
}

#[napi]
pub fn fuzzy_find(options: FuzzyFindOptions) -> AsyncTask<Search> {
    AsyncTask::new(Search(options))
}
