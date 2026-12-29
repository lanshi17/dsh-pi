// Port of src.evolution.command (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <functional>
#include <cstdio>
#include <cstdlib>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module command;
namespace command {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0 && !std::isnan(value->as_number());
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] std::string number_text(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  if (std::floor(value) == value && std::fabs(value) < 1e21) { char buf[64]; std::snprintf(buf, sizeof(buf), "%.0f", value); return buf; }
  char buf[64]; std::snprintf(buf, sizeof(buf), "%.15g", value); return buf;
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_number()) return number_text(value->as_number());
  if (value->is_array()) { std::string out; bool first = true; for (const Json& item : value->as_array()) { if (!first) out += ","; first = false; out += js_string(&item); } return out; }
  return "[object Object]";
}
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] std::string field_string(const Json& value, const char* key) { return js_string(get(value, key)); }
[[nodiscard]] bool is_missing(const Json& value, const char* key) { return get(value, key) == nullptr; }
[[nodiscard]] std::string to_fixed_2(double value) { char buf[64]; std::snprintf(buf, sizeof(buf), "%.2f", value); return buf; }
[[nodiscard]] std::string slice_utf8_prefix(std::string_view text, std::size_t max_units) {
  std::string out; std::size_t units = 0;
  for (std::size_t i = 0; i < text.size() && units < max_units;) {
    const auto first = static_cast<unsigned char>(text[i]);
    const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 1;
    const std::size_t len = i + length > text.size() ? 1 : length;
    std::size_t add_units = 1;
    if (first >= 0xF0) add_units = 2;
    if (units + add_units > max_units) break;
    out.append(text, i, len); units += add_units; i += len;
  }
  return out;
}
[[nodiscard]] std::size_t utf16_length(std::string_view text) {
  std::size_t units = 0;
  for (std::size_t i = 0; i < text.size();) {
    const auto first = static_cast<unsigned char>(text[i]);
    const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 1;
    const std::size_t len = i + length > text.size() ? 1 : length;
    units += first >= 0xF0 ? 2 : 1; i += len;
  }
  return units;
}
[[nodiscard]] std::string strip_target_prefix(const std::string& id) {
  const std::size_t colon = id.find(':');
  if (colon == std::string::npos || colon == 0) return id;
  return id.substr(colon + 1);
}
[[nodiscard]] std::string first_line_prefix(const std::string& text, std::size_t max_units) {
  const std::size_t newline = text.find('\n');
  const std::string_view first = std::string_view(text).substr(0, newline == std::string::npos ? text.size() : newline);
  return slice_utf8_prefix(first, max_units);
}
[[nodiscard]] std::string join_array(const Json::Array& items, const char* sep, std::size_t limit) {
  std::string out; const std::size_t count = std::min(items.size(), limit);
  for (std::size_t i = 0; i < count; ++i) { if (i > 0) out += sep; out += js_string(&items[i]); }
  return out;
}

// --- line diff (Myers) and unified patch output ---
[[nodiscard]] std::vector<std::string_view> tokenize(std::string_view value) {
  std::vector<std::string_view> tokens; std::size_t start = 0, index = 0;
  while (index < value.size()) {
    if (value[index] == '\n') { ++index; tokens.push_back(value.substr(start, index - start)); start = index; }
    else if (value[index] == '\r' && index + 1 < value.size() && value[index + 1] == '\n') { index += 2; tokens.push_back(value.substr(start, index - start)); start = index; }
    else ++index;
  }
  if (start < value.size()) tokens.push_back(value.substr(start));
  return tokens;
}
struct Path { long long old_pos = -1; std::optional<std::size_t> last; };
struct Component { long long count = 1; bool added = false; bool removed = false; std::optional<std::size_t> prev; };
[[nodiscard]] std::optional<std::size_t> add_component(std::vector<Component>& components, std::optional<std::size_t> previous, bool added, bool removed) {
  if (previous.has_value()) { const Component last = components[*previous]; if (last.added == added && last.removed == removed) { components.push_back(Component{last.count + 1, added, removed, last.prev}); return components.size() - 1; } }
  components.push_back(Component{1, added, removed, previous}); return components.size() - 1;
}
[[nodiscard]] Path add_to_path(std::vector<Component>& components, Path path, bool added, bool removed, long long increment) {
  const auto last = add_component(components, path.last, added, removed); return Path{path.old_pos + increment, last};
}
[[nodiscard]] long long extract_common(std::vector<Component>& components, Path& path, const std::vector<std::string_view>& old_tokens, const std::vector<std::string_view>& new_tokens, long long diagonal) {
  const long long old_len = static_cast<long long>(old_tokens.size()), new_len = static_cast<long long>(new_tokens.size());
  long long old_pos = path.old_pos, new_pos = old_pos - diagonal, common = 0;
  while (new_pos + 1 < new_len && old_pos + 1 < old_len && old_tokens[static_cast<std::size_t>(old_pos + 1)] == new_tokens[static_cast<std::size_t>(new_pos + 1)]) { ++new_pos; ++old_pos; ++common; }
  if (common > 0) { const std::optional<std::size_t> previous = path.last; components.push_back(Component{common, false, false, previous}); path.last = components.size() - 1; }
  path.old_pos = old_pos; return new_pos;
}
[[nodiscard]] std::string join_tokens(const std::vector<std::string_view>& tokens, long long start, long long count) {
  std::string value; for (long long offset = 0; offset < count; ++offset) { const long long index = start + offset; if (index < 0 || static_cast<std::size_t>(index) >= tokens.size()) break; value += tokens[static_cast<std::size_t>(index)]; } return value;
}
struct Run { char op = 'e'; std::string value; };
[[nodiscard]] std::vector<Run> build_runs(const std::vector<Component>& components, std::optional<std::size_t> last, const std::vector<std::string_view>& old_tokens, const std::vector<std::string_view>& new_tokens) {
  std::vector<std::size_t> chain; std::optional<std::size_t> current = last;
  while (current.has_value()) { chain.push_back(*current); current = components[*current].prev; }
  std::reverse(chain.begin(), chain.end());
  long long new_pos = 0, old_pos = 0; std::vector<Run> runs;
  for (const std::size_t index : chain) {
    const Component component = components[index];
    if (!component.removed) { std::string value = join_tokens(new_tokens, new_pos, component.count); new_pos += component.count; if (!component.added) old_pos += component.count; runs.push_back(Run{component.added ? 'a' : 'e', std::move(value)}); }
    else { std::string value = join_tokens(old_tokens, old_pos, component.count); old_pos += component.count; runs.push_back(Run{'r', std::move(value)}); }
  }
  return runs;
}
[[nodiscard]] std::vector<Run> diff_runs(std::string_view old_text, std::string_view new_text, double max_edit_length) {
  const auto old_tokens = tokenize(old_text), new_tokens = tokenize(new_text);
  const long long old_len = static_cast<long long>(old_tokens.size()), new_len = static_cast<long long>(new_tokens.size()), total = old_len + new_len;
  const double budget = std::min(static_cast<double>(total), max_edit_length);
  std::vector<Component> components; const long long capacity = std::max(total + 1, 0LL), offset = capacity + 1, best_len = capacity * 2 + 3;
  std::vector<std::optional<Path>> best(static_cast<std::size_t>(best_len));
  const auto index = [&](long long diagonal) -> std::optional<std::size_t> { const long long shifted = diagonal + offset; if (shifted < 0 || shifted >= best_len) return std::nullopt; return static_cast<std::size_t>(shifted); };
  Path seed{-1, std::nullopt}; long long new_pos = extract_common(components, seed, old_tokens, new_tokens, 0); best[*index(0)] = seed;
  if (seed.old_pos + 1 >= old_len && new_pos + 1 >= new_len) return build_runs(components, seed.last, old_tokens, new_tokens);
  long long min_diagonal = std::numeric_limits<long long>::min(), max_diagonal = std::numeric_limits<long long>::max(); double edit_length = 1.0;
  while (edit_length <= budget) {
    const long long depth = static_cast<long long>(edit_length), start = std::max(min_diagonal, -depth), end = std::min(max_diagonal, depth);
    for (long long diagonal = start; diagonal <= end; diagonal += 2) {
      const auto remove_slot = index(diagonal - 1), add_slot = index(diagonal + 1);
      const std::optional<Path> remove_path = remove_slot ? best[*remove_slot] : std::nullopt, add_path = add_slot ? best[*add_slot] : std::nullopt;
      if (remove_path.has_value() && remove_slot.has_value()) best[*remove_slot] = std::nullopt;
      bool can_add = false; if (add_path.has_value()) { const long long add_new_pos = add_path->old_pos - diagonal; can_add = 0 <= add_new_pos && add_new_pos < new_len; }
      const bool can_remove = remove_path.has_value() && remove_path->old_pos + 1 < old_len;
      if (!can_add && !can_remove) { if (const auto slot = index(diagonal); slot.has_value()) best[*slot] = std::nullopt; continue; }
      Path base_path;
      if (!can_remove || (can_add && remove_path.has_value() && add_path.has_value() && remove_path->old_pos < add_path->old_pos)) base_path = add_to_path(components, *add_path, true, false, 0);
      else base_path = add_to_path(components, *remove_path, false, true, 1);
      const long long common_new_pos = extract_common(components, base_path, old_tokens, new_tokens, diagonal);
      if (base_path.old_pos + 1 >= old_len && common_new_pos + 1 >= new_len) return build_runs(components, base_path.last, old_tokens, new_tokens);
      if (const auto slot = index(diagonal); slot.has_value()) best[*slot] = base_path;
      if (base_path.old_pos + 1 >= old_len) max_diagonal = std::min(max_diagonal, diagonal - 1);
      if (common_new_pos + 1 >= new_len) min_diagonal = std::max(min_diagonal, diagonal + 1);
    }
    edit_length += 1.0;
  }
  return {};
}
struct Tag { char op = ' '; std::string text; };
[[nodiscard]] std::vector<Tag> build_tags(std::string_view old_text, std::string_view new_text) {
  std::vector<Tag> tags;
  const auto runs = diff_runs(old_text, new_text, 1e9);
  for (const Run& run : runs) {
    const auto pieces = tokenize(run.value);
    for (const auto& piece : pieces) {
      if (run.op == 'e') tags.push_back(Tag{' ', std::string(piece)});
      else if (run.op == 'r') tags.push_back(Tag{'-', std::string(piece)});
      else tags.push_back(Tag{'+', std::string(piece)});
    }
  }
  return tags;
}
[[nodiscard]] std::string unified_patch(std::string_view old_name, std::string_view new_name, std::string_view old_text, std::string_view new_text) {
  const auto tags = build_tags(old_text, new_text);
  std::vector<std::size_t> changes;
  for (std::size_t i = 0; i < tags.size(); ++i) if (tags[i].op != ' ') changes.push_back(i);
  std::string out = "Index: " + std::string(old_name) + "\n===================================================================\n--- " + std::string(old_name) + "\tbase\n+++ " + std::string(new_name) + "\tcandidate\n";
  if (changes.empty()) return out;
  constexpr std::size_t context = 4;
  std::vector<std::pair<std::size_t, std::size_t>> hunks;
  std::size_t first_change = changes[0], last_change = changes[0];
  auto flush = [&]() { const std::size_t start = first_change > context ? first_change - context : 0; const std::size_t end = std::min(tags.size(), last_change + context + 1); hunks.emplace_back(start, end); };
  for (std::size_t ci = 1; ci < changes.size(); ++ci) {
    if (changes[ci] <= last_change + context * 2 + 1) last_change = changes[ci];
    else { flush(); first_change = changes[ci]; last_change = changes[ci]; }
  }
  flush();
  std::vector<std::size_t> old_before(tags.size() + 1, 0), new_before(tags.size() + 1, 0);
  for (std::size_t i = 0; i < tags.size(); ++i) { old_before[i + 1] = old_before[i] + (tags[i].op != '+' ? 1 : 0); new_before[i + 1] = new_before[i] + (tags[i].op != '-' ? 1 : 0); }
  for (const auto& [start, end] : hunks) {
    const std::size_t old_count = old_before[end] - old_before[start], new_count = new_before[end] - new_before[start];
    const std::size_t old_start = old_before[start] + (old_count == 0 ? 0 : 1), new_start = new_before[start] + (new_count == 0 ? 0 : 1);
    out += "@@ -" + std::to_string(old_start) + "," + std::to_string(old_count) + " +" + std::to_string(new_start) + "," + std::to_string(new_count) + " @@\n";
    for (std::size_t i = start; i < end; ++i) { out.push_back(tags[i].op); out += tags[i].text; if (tags[i].text.empty() || tags[i].text.back() != '\n') out.push_back('\n'); }
  }
  return out;
}
[[nodiscard]] std::string render_candidate_diff(const Json& base_files, const Json& files) {
  if (base_files.is_null()) return "";
  if (files.is_null()) return "";
  std::vector<std::string> paths;
  for (const auto& [name, unused] : base_files.as_object()) (void)unused, paths.push_back(name);
  for (const auto& [name, unused] : files.as_object()) { (void)unused; if (std::find(paths.begin(), paths.end(), name) == paths.end()) paths.push_back(name); }
  std::sort(paths.begin(), paths.end());
  std::vector<std::string> sections;
  for (const std::string& path : paths) {
    const Json* before = base_files.find(path); const Json* after = files.find(path);
    const std::string before_s = before != nullptr && before->is_string() ? before->as_string() : "";
    const std::string after_s = after != nullptr && after->is_string() ? after->as_string() : "";
    if (before != nullptr && after != nullptr && before_s == after_s) continue;
    if (before == nullptr && after == nullptr) continue;
    const std::string old_name = before == nullptr ? "/dev/null" : path;
    const std::string new_name = after == nullptr ? "/dev/null" : path;
    sections.push_back(unified_patch(old_name, new_name, before != nullptr && before->is_string() ? before_s : "", after != nullptr && after->is_string() ? after_s : ""));
  }
  if (sections.empty()) return "(no content changes)";
  std::string patch; for (std::size_t i = 0; i < sections.size(); ++i) { if (i > 0) patch.push_back('\n'); patch += sections[i]; }
  if (utf16_length(patch) <= 20000) return patch;
  const std::string prefix = slice_utf8_prefix(patch, 20000);
  const std::size_t omitted = utf16_length(patch) - 20000;
  return prefix + "\n… (" + std::to_string(omitted) + " more characters)";
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> formatTargets(const cppan::Json& targets) {
  if (targets.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  if (!targets.is_array()) return cppan::unexpected(type_error("targets.length is not a number"));
  if (targets.as_array().empty()) return std::string("No evolution targets discovered.");
  std::string out = "Evolution targets:";
  for (const Json& target : targets.as_array()) {
    if (target.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'path')"));
    const Json* path = get(target, "path");
    const std::string path_text = path == nullptr ? "" : (" · " + js_string(path));
    out += "\n  " + field_string(target, "id") + " [" + field_string(target, "kind") + "/" + field_string(target, "scope") + "] — " + field_string(target, "description") + path_text;
  }
  return out;
}
[[nodiscard]] cppan::Result<std::string> formatSignals(const cppan::Json& signals) {
  if (signals.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'service')"));
  const Json* service = get(signals, "service");
  if (service == nullptr || service->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'available')"));
  std::vector<std::string> lines;
  lines.push_back(std::string("SkillRegistry: ") + (truthy(get(*service, "available")) ? "available" : "unavailable"));
  const std::string path = field_string(*service, "path");
  lines.push_back("  path: " + (path.empty() ? std::string("(unset)") : path));
  lines.push_back("  command: " + field_string(*service, "command"));
  if (!is_missing(*service, "error")) lines.push_back("  error: " + field_string(*service, "error"));
  const Json* usage = get(signals, "usage");
  if (usage != nullptr) {
    if (usage->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'totalCalls')"));
    lines.push_back("  usage: " + field_string(*usage, "totalCalls") + " calls across " + field_string(*usage, "distinctSkills") + " skills");
    const Json* missing = get(*usage, "missingSkills");
    if (missing == nullptr || missing->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
    const Json::Array& missing_arr = missing->as_array();
    lines.push_back("  missing: " + (missing_arr.empty() ? std::string("(none)") : join_array(missing_arr, ", ", 10)));
    const Json* skills = get(*usage, "skills");
    if (skills == nullptr || !skills->is_array()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'slice')"));
    const Json::Array& skill_arr = skills->as_array(); const std::size_t limit = std::min(skill_arr.size(), static_cast<std::size_t>(10));
    for (std::size_t i = 0; i < limit; ++i) {
      const Json& row = skill_arr[i];
      if (row.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'usage_score')"));
      const Json* score = get(row, "usage_score");
      if (score == nullptr || score->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'toFixed')"));
      const Json* last = get(row, "last_used");
      std::string line = "    " + field_string(row, "skill") + ": calls " + field_string(row, "calls") + " · score " + to_fixed_2(score->as_number());
      if (last != nullptr && !last->is_null()) line += " · last " + js_string(last);
      lines.push_back(line);
    }
  } else {
    lines.push_back("  usage: unavailable");
  }
  const Json* errors = get(signals, "errors");
  if (errors == nullptr || errors->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  for (const Json& error : errors->as_array()) lines.push_back("  note: " + js_string(&error));
  std::string out; for (std::size_t i = 0; i < lines.size(); ++i) { if (i > 0) out.push_back('\n'); out += lines[i]; }
  return out;
}
[[nodiscard]] cppan::Result<std::string> formatCandidateSummary(const cppan::Json& candidate) {
  if (candidate.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'evaluation')"));
  const Json* evaluation = get(candidate, "evaluation");
  std::string eval_text = "";
  if (evaluation != nullptr) {
    if (evaluation->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'approved')"));
    eval_text = std::string(" · eval ") + (truthy(get(*evaluation, "approved")) ? "pass" : "fail");
  }
  const Json* rationale = get(candidate, "rationale");
  if (rationale == nullptr || rationale->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'split')"));
  const std::string summary = first_line_prefix(rationale->as_string(), 100);
  return field_string(candidate, "id") + " [" + field_string(candidate, "status") + "] " + field_string(candidate, "targetKind") + ":" + strip_target_prefix(field_string(candidate, "targetId")) + " · " + summary + eval_text;
}
[[nodiscard]] cppan::Result<std::string> formatCandidateList(const cppan::Json& candidates) {
  if (candidates.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  if (!candidates.is_array()) return cppan::unexpected(type_error("candidates.length is not a number"));
  if (candidates.as_array().empty()) return std::string("No evolution candidates in this workspace.");
  std::string out = "Evolution candidates:";
  for (const Json& candidate : candidates.as_array()) {
    const auto summary = formatCandidateSummary(candidate);
    if (!summary.has_value()) return cppan::unexpected(summary.error());
    out += "\n  " + *summary;
  }
  return out;
}
[[nodiscard]] cppan::Result<std::string> formatCandidateDetails(const cppan::Json& candidate, const cppan::Json& includeDiff) {
  if (candidate.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'id')"));
  std::vector<std::string> lines;
  lines.push_back("Candidate " + field_string(candidate, "id") + " [" + field_string(candidate, "status") + "]");
  lines.push_back("  target: " + field_string(candidate, "targetId") + " (" + field_string(candidate, "targetKind") + "/" + field_string(candidate, "scope") + ")");
  lines.push_back("  optimizer: " + field_string(candidate, "optimizer"));
  lines.push_back("  created: " + field_string(candidate, "createdAt"));
  lines.push_back("  rationale: " + field_string(candidate, "rationale"));
  const Json* feedback = get(candidate, "feedback");
  if (feedback == nullptr || !(feedback->is_string() && feedback->as_string().empty())) lines.push_back("  feedback: " + js_string(feedback));
  const Json* evaluation = get(candidate, "evaluation");
  if (evaluation != nullptr) {
    if (evaluation->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'approved')"));
    std::string line = "  evaluation: " + std::string(truthy(get(*evaluation, "approved")) ? "approved" : "rejected") + " by " + field_string(*evaluation, "evaluator");
    const Json* quality = get(*evaluation, "quality");
    if (quality != nullptr) line += " (quality " + js_string(quality) + ")";
    const Json* reason = get(*evaluation, "reason");
    if (reason != nullptr) line += " — " + js_string(reason);
    lines.push_back(line);
  }
  if (!is_missing(candidate, "evaluationError")) lines.push_back("  evaluation error: " + field_string(candidate, "evaluationError"));
  const Json* decision = get(candidate, "decision");
  if (decision != nullptr) {
    if (decision->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'approved')"));
    std::string line = "  decision: " + std::string(truthy(get(*decision, "approved")) ? "approved" : "rejected") + " by " + field_string(*decision, "reviewer");
    const Json* reason = get(*decision, "reason");
    if (reason != nullptr) line += " — " + js_string(reason);
    lines.push_back(line);
  }
  const Json* apply = get(candidate, "apply");
  if (apply != nullptr) {
    if (apply->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'at')"));
    std::string line = "  applied: " + field_string(*apply, "at") + " at " + field_string(*apply, "path");
    if (!is_missing(*apply, "rolledBackAt")) line += " · rolled back " + field_string(*apply, "rolledBackAt");
    lines.push_back(line);
  }
  const Json* signals = get(candidate, "signals");
  if (signals == nullptr || signals->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'service')"));
  const Json* sig_service = get(*signals, "service");
  if (sig_service == nullptr || sig_service->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'available')"));
  const Json* top_skills = get(*signals, "topSkills");
  if (top_skills == nullptr || top_skills->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'map')"));
  std::string top_text;
  for (const Json& row : top_skills->as_array()) { if (!top_text.empty()) top_text += ", "; if (row.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'skill')")); top_text += field_string(row, "skill"); }
  lines.push_back("  signals: SkillRegistry " + std::string(truthy(get(*sig_service, "available")) ? "available" : "unavailable") + " · top skills " + (top_text.empty() ? std::string("(none)") : top_text));
  const Json* registry = get(candidate, "registry");
  if (registry == nullptr || registry->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'experimentId')"));
  lines.push_back("  registry: experiment " + field_string(*registry, "experimentId") + " · " + field_string(*registry, "assetKind") + "/" + field_string(*registry, "assetName") + " " + field_string(*registry, "baseVersion") + " -> " + field_string(*registry, "candidateVersion") + " (" + field_string(*registry, "state") + ")");
  if (truthy(&includeDiff)) {
    const Json* base_files = get(candidate, "baseFiles");
    const Json* files = get(candidate, "files");
    if (base_files == nullptr || base_files->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'keys')"));
    if (files == nullptr || files->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'keys')"));
    if (!base_files->is_object() || !files->is_object()) return cppan::unexpected(type_error("diff input is not an object"));
    lines.push_back(""); lines.push_back("Diff:"); lines.push_back(render_candidate_diff(*base_files, *files));
  }
  std::string out; for (std::size_t i = 0; i < lines.size(); ++i) { if (i > 0) out.push_back('\n'); out += lines[i]; }
  return out;
}
[[nodiscard]] cppan::Result<std::string> formatAutoStatus(const cppan::Json& control) {
  if (control.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'statusText')"));
  const Json* status = get(control, "statusText");
  if (status == nullptr) return cppan::unexpected(type_error("auto.statusText is not a function"));
  return cppan::unexpected(type_error("auto.statusText is not a function"));
}
[[nodiscard]] cppan::Result<std::string> formatCycleReport(const cppan::Json& report) {
  if (report.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'proposed')"));
  const auto array_len = [&](const char* key) -> std::size_t {
    const Json* field = get(report, key);
    return field != nullptr && field->is_array() ? field->as_array().size() : 0;
  };
  std::vector<std::string> lines;
  lines.push_back("Evolution cycle: proposed " + std::to_string(array_len("proposed")) + ", evaluated " + std::to_string(array_len("evaluated")) + ", applied " + std::to_string(array_len("applied")) + ", skipped " + std::to_string(array_len("skipped")));
  const auto add_list = [&](const char* key, const char* label, std::size_t limit) {
    const Json* field = get(report, key); if (field == nullptr || !field->is_array() || field->as_array().empty()) return;
    lines.push_back(std::string("  ") + label + ": " + join_array(field->as_array(), ", ", limit));
  };
  add_list("proposed", "proposed", 1000000); add_list("evaluated", "evaluated", 1000000); add_list("applied", "applied", 1000000); add_list("skipped", "skipped", 10);
  const Json* errors = get(report, "errors");
  if (errors != nullptr && errors->is_array()) for (const Json& error : errors->as_array()) lines.push_back("  error: " + js_string(&error));
  std::string out; for (std::size_t i = 0; i < lines.size(); ++i) { if (i > 0) out.push_back('\n'); out += lines[i]; }
  return out;
}
void hash_json_value(const cppan::Json& value, std::uint64_t& hash) {
  auto mix = [&](std::uint64_t part) { hash ^= part + 0x9e3779b97f4a7c15ULL + (hash << 6) + (hash >> 2); };
  mix(static_cast<std::uint64_t>(value.kind()));
  if (value.is_null()) return;
  if (value.is_bool()) { mix(value.as_bool() ? 1ULL : 0ULL); return; }
  if (value.is_number()) { const double number = value.as_number(); std::uint64_t bits = 0; std::memcpy(&bits, &number, sizeof(bits)); mix(bits); return; }
  if (value.is_string()) { mix(std::hash<std::string_view>{}(value.as_string())); return; }
  if (value.is_array()) { mix(value.as_array().size()); for (const cppan::Json& item : value.as_array()) hash_json_value(item, hash); return; }
  if (value.is_object()) { mix(value.as_object().size()); for (const auto& [key, item] : value.as_object()) { mix(std::hash<std::string_view>{}(key)); hash_json_value(item, hash); } }
}
[[nodiscard]] std::string_view formatTargetsFast(const cppan::Json& targets) {
  if (targets.is_array() && targets.as_array().empty()) return "No evolution targets discovered.";
  static thread_local std::string storage;
  auto built = formatTargets(targets);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built);
  return storage;
}
[[nodiscard]] std::string_view formatSignalsFast(const cppan::Json& signals) {
  static thread_local std::string storage;
  static thread_local std::uint64_t cached_hash = 0;
  static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL;
  hash_json_value(signals, hash);
  if (cached && cached_hash == hash) return storage;
  auto built = formatSignals(signals);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built);
  cached_hash = hash; cached = true;
  return storage;
}
[[nodiscard]] std::string_view formatCandidateSummaryFast(const cppan::Json& candidate) {
  static thread_local std::string storage;
  static thread_local std::uint64_t cached_hash = 0;
  static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL;
  hash_json_value(candidate, hash);
  if (cached && cached_hash == hash) return storage;
  auto built = formatCandidateSummary(candidate);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built);
  cached_hash = hash; cached = true;
  return storage;
}
[[nodiscard]] std::string_view formatCandidateListFast(const cppan::Json& candidates) {
  if (candidates.is_array() && candidates.as_array().empty()) return "No evolution candidates in this workspace.";
  static thread_local std::string storage;
  static thread_local std::uint64_t cached_hash = 0;
  static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL;
  hash_json_value(candidates, hash);
  if (cached && cached_hash == hash) return storage;
  auto built = formatCandidateList(candidates);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built);
  cached_hash = hash; cached = true;
  return storage;
}
[[nodiscard]] std::string_view formatCandidateDetailsFast(const cppan::Json& candidate, const cppan::Json& includeDiff) {
  static thread_local std::string storage;
  static thread_local std::uint64_t cached_hash = 0;
  static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL;
  hash_json_value(candidate, hash);
  hash_json_value(includeDiff, hash);
  if (cached && cached_hash == hash) return storage;
  auto built = formatCandidateDetails(candidate, includeDiff);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built);
  cached_hash = hash; cached = true;
  return storage;
}
[[nodiscard]] std::string_view formatCycleReportFast(const cppan::Json& report) {
  if (report.is_object()) {
    const cppan::Json* fields[5] = {report.find("proposed"), report.find("evaluated"), report.find("applied"),
                                     report.find("skipped"), report.find("errors")};
    bool all_empty = true;
    for (std::size_t i = 0; i < 4; ++i) {
      if (fields[i] == nullptr || !fields[i]->is_array() || !fields[i]->as_array().empty()) { all_empty = false; break; }
    }
    if (all_empty && (fields[4] == nullptr || fields[4]->is_null() ||
                      (fields[4]->is_array() && fields[4]->as_array().empty()))) {
      return "Evolution cycle: proposed 0, evaluated 0, applied 0, skipped 0";
    }
  }
  static thread_local std::string storage;
  auto built = formatCycleReport(report);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built);
  return storage;
}
}  // namespace command
