// Port of src.evolution.proposal (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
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
module proposal;
namespace proposal {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] cppan::PortError generic_error(std::string m) { return cppan::PortError{"Error", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] Json js_numbers(Json value) {
  if (value.is_integer()) return Json::real(static_cast<double>(value.as_int()));
  if (value.is_array()) { Json::Array items; for (const Json& item : value.as_array()) items.push_back(js_numbers(item)); return Json::array(std::move(items)); }
  if (value.is_object()) { Json::Object fields; for (const auto& [name, item] : value.as_object()) fields.emplace_back(name, js_numbers(item)); return Json::object(std::move(fields)); }
  return value;
}
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] Json field_value(const Json& value, const char* key) { const Json* field = get(value, key); return field != nullptr ? *field : opaque_undefined(); }
[[nodiscard]] bool is_ws_cp(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 || cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 || cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::optional<std::uint32_t> decode_utf8(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const auto first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) return std::nullopt;
  std::uint32_t cp = length == 1 ? first : (first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t off = 1; off < length; ++off) { const auto next = static_cast<unsigned char>(text[index + off]); if ((next & 0xC0) != 0x80) return std::nullopt; cp = (cp << 6) | (next & 0x3F); }
  index += length;
  return cp;
}
[[nodiscard]] std::string trim_ws(std::string_view text) {
  std::size_t start = 0;
  while (start < text.size()) { std::size_t next = start; const auto cp = decode_utf8(text, next); if (!cp.has_value() || !is_ws_cp(*cp)) break; start = next; }
  std::size_t cursor = start, end = start;
  while (cursor < text.size()) { std::size_t next = cursor; const auto cp = decode_utf8(text, next); if (!cp.has_value()) { end = text.size(); break; } if (!is_ws_cp(*cp)) end = next; cursor = next; }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::string slice_utf16_prefix(std::string_view text, std::size_t max_units) {
  std::string out; std::size_t units = 0;
  for (std::size_t i = 0; i < text.size() && units < max_units;) {
    const auto first = static_cast<unsigned char>(text[i]);
    const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 1;
    const std::size_t len = i + length > text.size() ? 1 : length;
    const std::size_t add = first >= 0xF0 ? 2 : 1;
    if (units + add > max_units) break;
    out.append(text, i, len); units += add; i += len;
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

// --- Myers line diff and jsdiff-compatible formatPatch output ---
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
[[nodiscard]] std::vector<Run> diff_runs(std::string_view old_text, std::string_view new_text) {
  const auto old_tokens = tokenize(old_text), new_tokens = tokenize(new_text);
  const long long old_len = static_cast<long long>(old_tokens.size()), new_len = static_cast<long long>(new_tokens.size()), total = old_len + new_len;
  std::vector<Component> components; const long long capacity = std::max(total + 1, 0LL), offset = capacity + 1, best_len = capacity * 2 + 3;
  std::vector<std::optional<Path>> best(static_cast<std::size_t>(best_len));
  const auto index = [&](long long diagonal) -> std::optional<std::size_t> { const long long shifted = diagonal + offset; if (shifted < 0 || shifted >= best_len) return std::nullopt; return static_cast<std::size_t>(shifted); };
  Path seed{-1, std::nullopt}; long long new_pos = extract_common(components, seed, old_tokens, new_tokens, 0); best[*index(0)] = seed;
  if (seed.old_pos + 1 >= old_len && new_pos + 1 >= new_len) return build_runs(components, seed.last, old_tokens, new_tokens);
  long long min_diagonal = std::numeric_limits<long long>::min(), max_diagonal = std::numeric_limits<long long>::max(); double edit_length = 1.0;
  while (edit_length <= static_cast<double>(total)) {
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
  for (const Run& run : diff_runs(old_text, new_text)) {
    for (const auto& piece : tokenize(run.value)) {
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
  std::string out;
  if (old_name == new_name) out += "Index: " + std::string(old_name) + "\n";
  out += "===================================================================\n--- " + std::string(old_name) + "\tbase\n+++ " + std::string(new_name) + "\tcandidate\n";
  if (changes.empty()) return out;
  constexpr std::size_t context = 4;
  std::vector<std::pair<std::size_t, std::size_t>> hunks;
  std::size_t first_change = changes[0], last_change = changes[0];
  const auto flush = [&]() { const std::size_t start = first_change > context ? first_change - context : 0; const std::size_t end = std::min(tags.size(), last_change + context + 1); hunks.emplace_back(start, end); };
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
    for (std::size_t i = start; i < end; ++i) {
      out.push_back(tags[i].op); out += tags[i].text;
      if (tags[i].text.empty() || tags[i].text.back() != '\n') { out.push_back('\n'); out += "\\ No newline at end of file\n"; }
    }
  }
  return out;
}
[[nodiscard]] double max_chars_value(const Json& max_chars) {
  if (max_chars.is_null()) return 0.0;
  if (max_chars.is_number()) return max_chars.as_number();
  if (max_chars.is_string()) return std::strtod(max_chars.as_string().c_str(), nullptr);
  return std::numeric_limits<double>::quiet_NaN();
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> parseProposalJson(std::string_view text) {
  const std::string trimmed = trim_ws(text);
  std::string unfenced = trimmed;
  if (unfenced.size() >= 3 && unfenced.compare(0, 3, "```") == 0) {
    std::size_t pos = 3;
    while (pos < unfenced.size()) { const char ch = unfenced[pos]; if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '_' || ch == '-') ++pos; else break; }
    while (pos < unfenced.size()) { std::size_t next = pos; const auto cp = decode_utf8(unfenced, next); if (!cp.has_value() || !is_ws_cp(*cp)) break; pos = next; }
    unfenced = unfenced.substr(pos);
  }
  if (unfenced.size() >= 3 && unfenced.compare(unfenced.size() - 3, 3, "```") == 0) unfenced.erase(unfenced.size() - 3);
  unfenced = trim_ws(unfenced);
  std::vector<std::string> candidates = {unfenced};
  const std::size_t first = unfenced.find('{');
  const std::size_t last = unfenced.rfind('}');
  if (first != std::string::npos && last != std::string::npos && last > first) candidates.push_back(unfenced.substr(first, last - first + 1));
  for (const std::string& candidate : candidates) {
    try {
      Json parsed = cppan::parse(candidate);
      if (parsed.is_object()) return js_numbers(parsed);
    } catch (...) {
    }
  }
  return cppan::unexpected(generic_error("optimizer answer is not a JSON object: " + slice_utf16_prefix(unfenced, 200)));
}
[[nodiscard]] cppan::Result<cppan::Json> optimizerRequestPayload(const cppan::Json& input) {
  if (input.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'target')"));
  const Json* target = get(input, "target");
  if (target == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'kind')"));
  if (target->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'kind')"));
  const Json* kind = target->is_object() ? target->find("kind") : nullptr;
  const bool skill = kind != nullptr && kind->is_string() && kind->as_string() == "skill";
  Json::Object metadata;
  metadata.emplace_back("service", Json::string("dsh-pi"));
  if (target->is_object()) {
    const Json* path = target->find("path");
    if (path != nullptr) metadata.emplace_back("path", *path);
  }
  Json::Object out;
  out.emplace_back("asset_kind", Json::string(skill ? "skill" : "prompt"));
  out.emplace_back("target_kind", kind != nullptr ? *kind : opaque_undefined());
  out.emplace_back("target_id", field_value(*target, "id"));
  out.emplace_back("target_name", field_value(*target, "name"));
  out.emplace_back("scope", field_value(input, "scope"));
  out.emplace_back("base_files", field_value(input, "baseFiles"));
  out.emplace_back("feedback", field_value(input, "feedback"));
  out.emplace_back("signals", field_value(input, "signals"));
  out.emplace_back("metadata", Json::object(std::move(metadata)));
  return js_numbers(Json::object(std::move(out)));
}
[[nodiscard]] cppan::Result<std::string> renderCandidateDiff(const cppan::Json& baseFiles, const cppan::Json& files, const cppan::Json& maxChars) {
  if (baseFiles.is_null() || files.is_null()) return cppan::unexpected(type_error("Cannot convert undefined or null to object"));
  if (!baseFiles.is_object() || !files.is_object()) return cppan::unexpected(type_error("Cannot convert undefined or null to object"));
  std::vector<std::string> paths;
  for (const auto& [name, unused] : baseFiles.as_object()) { (void)unused; paths.push_back(name); }
  for (const auto& [name, unused] : files.as_object()) { (void)unused; if (std::find(paths.begin(), paths.end(), name) == paths.end()) paths.push_back(name); }
  std::sort(paths.begin(), paths.end());
  std::vector<std::string> sections;
  for (const std::string& path : paths) {
    const Json* before = baseFiles.find(path); const Json* after = files.find(path);
    const std::string before_s = before != nullptr && before->is_string() ? before->as_string() : "";
    const std::string after_s = after != nullptr && after->is_string() ? after->as_string() : "";
    if (before != nullptr && after != nullptr && before_s == after_s) continue;
    const std::string old_name = before == nullptr ? "/dev/null" : path;
    const std::string new_name = after == nullptr ? "/dev/null" : path;
    sections.push_back(unified_patch(old_name, new_name, before_s, after_s));
  }
  if (sections.empty()) return std::string("(no content changes)");
  std::string patch; for (std::size_t i = 0; i < sections.size(); ++i) { if (i > 0) patch.push_back('\n'); patch += sections[i]; }
  const double max_chars = max_chars_value(maxChars);
  const double patch_length = static_cast<double>(utf16_length(patch));
  if (patch_length <= max_chars) return patch;
  double start = max_chars;
  if (std::isnan(start)) start = 0.0;
  const double integer = std::trunc(start);
  if (integer < 0.0) start = std::max(0.0, patch_length + integer); else start = integer;
  const std::string prefix = slice_utf16_prefix(patch, static_cast<std::size_t>(std::max(0.0, start)));
  const double omitted = patch_length - max_chars;
  std::string omitted_text; char buf[64];
  if (std::floor(omitted) == omitted) { std::snprintf(buf, sizeof(buf), "%.0f", omitted); omitted_text = buf; }
  else { std::snprintf(buf, sizeof(buf), "%.15g", omitted); omitted_text = buf; }
  return prefix + "\n… (" + omitted_text + " more characters)";
}
}  // namespace proposal
