// Port of src.terminal.core.slash (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <limits>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_set>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module slash;
namespace slash {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] Json opaque_function() { return Json::object({{"$opaque", Json::string("function")}}); }
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] bool is_ws(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::optional<std::uint32_t> decode_utf8(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                          : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) return std::nullopt;
  std::uint32_t cp = length == 1 ? static_cast<std::uint32_t>(first)
                   : static_cast<std::uint32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t offset = 1; offset < length; ++offset) {
    const unsigned char next = static_cast<unsigned char>(text[index + offset]);
    if ((next & 0xC0) != 0x80) return std::nullopt;
    cp = (cp << 6) | static_cast<std::uint32_t>(next & 0x3F);
  }
  index += length;
  return cp;
}
void append_utf8(std::string& out, std::uint32_t cp) {
  if (cp <= 0x7F) out.push_back(static_cast<char>(cp));
  else if (cp <= 0x7FF) {
    out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else if (cp <= 0xFFFF) {
    out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else {
    out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  }
}
[[nodiscard]] std::size_t skip_ws(std::string_view text, std::size_t index) {
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    index = next;
  }
  return index;
}
[[nodiscard]] std::string trim_ws(std::string_view text) {
  const std::size_t start = skip_ws(text, 0);
  std::size_t cursor = start;
  std::size_t end = start;
  while (cursor < text.size()) {
    std::size_t next = cursor;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { end = text.size(); break; }
    if (!is_ws(*cp)) end = next;
    cursor = next;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::size_t utf16_length(std::string_view text) {
  std::size_t units = 0;
  std::size_t index = 0;
  while (index < text.size()) {
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { ++units; ++index; continue; }
    units += *cp > 0xFFFF ? 2 : 1;
  }
  return units;
}
[[nodiscard]] std::string lower_utf8(std::string_view text) {
  std::string out;
  std::size_t index = 0;
  while (index < text.size()) {
    const std::size_t begin = index;
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { out.append(text, begin, index - begin); continue; }
    std::uint32_t lowered = *cp;
    if (lowered >= 'A' && lowered <= 'Z') lowered += 32;
    else if ((lowered >= 0x00C0 && lowered <= 0x00D6) || (lowered >= 0x00D8 && lowered <= 0x00DE)) lowered += 32;
    else if (lowered >= 0x0100 && lowered <= 0x017E && (lowered % 2) == 0) lowered += 1;
    else if (lowered == 0x0178) lowered = 0x00FF;
    append_utf8(out, lowered);
  }
  return out;
}
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value > 0 ? "Infinity" : "-Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (result.ec == std::errc()) return std::string(buffer, result.ptr);
  return "NaN";
}
[[nodiscard]] std::string js_value_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_string()) return value->as_string();
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_integer()) return std::to_string(value->as_int());
  if (value->is_number()) return js_number(value->as_number());
  if (value->is_array()) {
    std::string out;
    bool first = true;
    for (const Json& item : value->as_array()) {
      if (!first) out.push_back(',');
      first = false;
      if (item.is_null()) continue;
      out += js_value_string(&item);
    }
    return out;
  }
  return "[object Object]";
}
[[nodiscard]] Json copy_or_undefined(const Json* value) {
  return value == nullptr ? opaque_undefined() : *value;
}
[[nodiscard]] bool has_whitespace(std::string_view text) {
  std::size_t index = 0;
  while (index < text.size()) {
    const auto cp = decode_utf8(text, index);
    if (cp.has_value() && is_ws(*cp)) return true;
    if (!cp.has_value()) { ++index; continue; }
  }
  return false;
}
[[nodiscard]] bool ends_with_whitespace(std::string_view text) {
  std::size_t index = 0;
  bool last_ws = false;
  while (index < text.size()) {
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { ++index; last_ws = false; continue; }
    last_ws = is_ws(*cp);
  }
  return last_ws;
}
[[nodiscard]] std::vector<std::string> split_nonempty(std::string_view text) {
  std::vector<std::string> tokens;
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (cp.has_value() && is_ws(*cp)) { index = next; continue; }
    if (!cp.has_value()) { ++index; continue; }
    const std::size_t start = index;
    index = next;
    while (index < text.size()) {
      std::size_t probe = index;
      const auto current = decode_utf8(text, probe);
      if (!current.has_value()) { ++index; continue; }
      if (is_ws(*current)) break;
      index = probe;
    }
    tokens.emplace_back(text.substr(start, index - start));
  }
  return tokens;
}
[[nodiscard]] std::vector<std::string> split_top_level(std::string_view text, char separator) {
  std::vector<std::string> parts;
  int depth = 0;
  std::size_t start = 0;
  for (std::size_t index = 0; index < text.size(); ++index) {
    const char ch = text[index];
    if (ch == '[' || ch == '<') ++depth;
    else if (ch == ']' || ch == '>') depth = std::max(0, depth - 1);
    else if (ch == separator && depth == 0) {
      parts.push_back(trim_ws(text.substr(start, index - start)));
      start = index + 1;
    }
  }
  parts.push_back(trim_ws(text.substr(start)));
  std::vector<std::string> filtered;
  for (std::string& part : parts) if (!part.empty()) filtered.push_back(std::move(part));
  return filtered;
}
[[nodiscard]] cppan::Result<std::vector<std::string>> hint_alternatives_impl(const Json& hint) {
  if (hint.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'trim')"));
  if (!hint.is_string()) return cppan::unexpected(type_error("hint.trim is not a function"));
  const std::string trimmed = trim_ws(hint.as_string());
  if (trimmed.empty() || trimmed.front() != '[') return std::vector<std::string>{};
  int depth = 0;
  long long end = -1;
  for (std::size_t index = 0; index < trimmed.size(); ++index) {
    const char ch = trimmed[index];
    if (ch == '[') ++depth;
    else if (ch == ']') {
      --depth;
      if (depth == 0) { end = static_cast<long long>(index); break; }
    }
  }
  if (end == -1) return std::vector<std::string>{};
  const std::vector<std::string> alternatives = split_top_level(
    std::string_view(trimmed).substr(1, static_cast<std::size_t>(end) - 1), '|');
  if (alternatives.size() <= 1) return std::vector<std::string>{};
  return alternatives;
}
[[nodiscard]] std::vector<std::string> expand_template(std::string_view templ) {
  const std::size_t open = templ.find('[');
  if (open == std::string_view::npos) return {std::string(templ)};
  int depth = 0;
  long long close = -1;
  for (std::size_t index = open; index < templ.size(); ++index) {
    const char ch = templ[index];
    if (ch == '[') ++depth;
    else if (ch == ']') {
      --depth;
      if (depth == 0) { close = static_cast<long long>(index); break; }
    }
  }
  if (close == -1) return {std::string(templ)};
  const std::string_view before = templ.substr(0, open);
  const std::string_view after = templ.substr(static_cast<std::size_t>(close) + 1);
  std::vector<std::string> expanded;
  for (const std::string& alternative : split_top_level(templ.substr(open + 1, static_cast<std::size_t>(close) - open - 1), '|')) {
    std::string combined;
    combined.append(before);
    combined += alternative;
    combined.append(after);
    for (std::string& item : expand_template(combined)) expanded.push_back(std::move(item));
  }
  return expanded;
}
[[nodiscard]] bool is_placeholder(std::string_view token) {
  return (token.starts_with('<') && token.ends_with('>')) || (token.starts_with('[') && token.ends_with(']'));
}
enum class OwnedMode { Undefined, Null, Other };
[[nodiscard]] const std::unordered_set<std::string>& alias_commands() {
  static const std::unordered_set<std::string> aliases = {"cls", "hist", "keys", "quit", "search"};
  return aliases;
}
[[nodiscard]] const std::unordered_set<std::string>& terminal_commands() {
  static const std::unordered_set<std::string> names = {
    "changes", "git", "preview", "clear", "cls", "copy", "details", "exit", "find", "help", "hist", "history",
    "keys", "model", "palette", "reload", "resume", "save", "scroll", "search", "status", "theme", "title", "tool", "view",
  };
  return names;
}
[[nodiscard]] cppan::Result<bool> is_alias_impl(std::string_view name, OwnedMode mode) {
  if (alias_commands().find(std::string(name)) == alias_commands().end()) return false;
  if (mode == OwnedMode::Undefined) return true;
  if (mode == OwnedMode::Null) return cppan::unexpected(type_error("Cannot read properties of null (reading 'has')"));
  return cppan::unexpected(type_error("owned.has is not a function"));
}
[[nodiscard]] cppan::Result<std::string> group_title_impl(std::string_view name, OwnedMode mode) {
  if (mode == OwnedMode::Other) return cppan::unexpected(type_error("owned?.has is not a function"));
  if (name == "dsh" || name.starts_with("dsh-")) return std::string("dsh-pi");
  if (name == "skills" || name.starts_with("skill:")) return std::string("Skills");
  if (mode == OwnedMode::Undefined && terminal_commands().find(std::string(name)) != terminal_commands().end()) {
    return std::string("Terminal");
  }
  return std::string("Host");
}
[[nodiscard]] Json help_entry_impl(const Json& command) {
  const std::string name = "/" + js_value_string(get(command, "name"));
  std::string args;
  const Json* hint = get(command, "hint");
  if (hint != nullptr && !hint->is_null()) args = js_value_string(hint);
  Json::Object out;
  out.emplace_back("name", Json::string(name));
  out.emplace_back("args", Json::string(args));
  out.emplace_back("description", copy_or_undefined(get(command, "description")));
  return Json::object(std::move(out));
}
struct Suggestion {
  std::string label;
  Json value;
};
[[nodiscard]] cppan::Result<std::vector<Json>> skill_completions_impl(const Json& skills, std::string_view argument_prefix,
                                                                      std::string_view value_prefix,
                                                                      const Json* subcommands) {
  if (skills.is_null() || !skills.is_array()) return cppan::unexpected(type_error("skills is not iterable"));
  if (subcommands != nullptr && (subcommands->is_null() || !subcommands->is_array())) {
    return cppan::unexpected(type_error("subcommands is not iterable"));
  }
  const std::string trimmed = trim_ws(argument_prefix);
  if (trimmed != argument_prefix || argument_prefix.find(' ') != std::string_view::npos) return std::vector<Json>{};
  const std::string needle = lower_utf8(trimmed);
  std::unordered_set<std::string> seen;
  std::vector<Suggestion> items;
  if (subcommands != nullptr) {
    for (const Json& subcommand : subcommands->as_array()) {
      const std::string name = js_value_string(get(subcommand, "name"));
      if (!needle.empty() && !name.starts_with(needle)) continue;
      const Json* tail = get(subcommand, "tail");
      std::string value(value_prefix);
      value += name;
      if (tail != nullptr && !tail->is_null()) value += js_value_string(tail);
      Json::Object object;
      object.emplace_back("value", Json::string(std::move(value)));
      object.emplace_back("label", Json::string(name));
      object.emplace_back("description", copy_or_undefined(get(subcommand, "description")));
      items.push_back(Suggestion{name, Json::object(std::move(object))});
    }
  }
  for (const Json& skill : skills.as_array()) {
    std::string name = js_value_string(get(skill, "name"));
    if (name.starts_with("skill:")) name.erase(0, 6);
    if (name.empty() || seen.find(name) != seen.end()) continue;
    if (!needle.empty() && !lower_utf8(name).starts_with(needle)) continue;
    seen.insert(name);
    std::string value(value_prefix);
    value += name;
    Json::Object object;
    object.emplace_back("value", Json::string(std::move(value)));
    object.emplace_back("label", Json::string(name));
    const Json* description = get(skill, "description");
    if (description != nullptr && !(description->is_string() && description->as_string().empty())) {
      object.emplace_back("description", *description);
    }
    items.push_back(Suggestion{name, Json::object(std::move(object))});
  }
  std::stable_sort(items.begin(), items.end(), [](const Suggestion& left, const Suggestion& right) {
    return left.label < right.label;
  });
  std::vector<Json> out;
  for (Suggestion& item : items) out.push_back(std::move(item.value));
  return out;
}
[[nodiscard]] int bounded_distance(std::string_view left, std::string_view right, int limit) {
  const long long diff = static_cast<long long>(left.size()) - static_cast<long long>(right.size());
  if ((diff < 0 ? -diff : diff) > limit) return limit + 1;
  const std::size_t right_size = right.size();
  std::vector<int> previous(right_size + 1);
  for (std::size_t i = 0; i <= right_size; ++i) previous[i] = static_cast<int>(i);
  for (std::size_t left_index = 1; left_index <= left.size(); ++left_index) {
    std::vector<int> current(right_size + 1);
    current[0] = static_cast<int>(left_index);
    int row_min = current[0];
    for (std::size_t right_index = 1; right_index <= right_size; ++right_index) {
      const int substitution = previous[right_index - 1] + (left[left_index - 1] == right[right_index - 1] ? 0 : 1);
      const int insertion = current[right_index - 1] + 1;
      const int deletion = previous[right_index] + 1;
      const int value = std::min({substitution, insertion, deletion});
      current[right_index] = value;
      row_min = std::min(row_min, value);
    }
    if (row_min > limit) return limit + 1;
    previous = std::move(current);
  }
  return previous[right_size];
}
[[nodiscard]] std::vector<std::string> closest_matches(std::string_view input, const std::vector<std::string>& candidates) {
  const std::string needle = lower_utf8(trim_ws(input));
  if (needle.empty()) return {};
  const double raw_budget = std::floor(static_cast<double>(utf16_length(needle)) / 2.0);
  const int budget = static_cast<int>(std::max(1.0, std::min(3.0, raw_budget)));
  std::vector<std::pair<std::string, int>> scored;
  std::unordered_set<std::string> unique;
  for (const std::string& candidate : candidates) {
    if (!unique.insert(candidate).second) continue;
    const std::string normalized = lower_utf8(candidate);
    if (normalized == needle) continue;
    const int distance = bounded_distance(needle, normalized, budget);
    if (distance <= budget) scored.emplace_back(candidate, distance);
  }
  std::stable_sort(scored.begin(), scored.end(), [](const auto& left, const auto& right) {
    if (left.second != right.second) return left.second < right.second;
    return left.first < right.first;
  });
  std::vector<std::string> out;
  for (std::size_t i = 0; i < scored.size() && i < 2; ++i) out.push_back(scored[i].first);
  return out;
}
[[nodiscard]] std::string join_choices(const std::vector<std::string>& names) {
  if (names.empty()) return "";
  if (names.size() == 1) return names[0];
  std::string out;
  for (std::size_t i = 0; i + 1 < names.size(); ++i) {
    if (i != 0) out += ", ";
    out += names[i];
  }
  out += " or ";
  out += names.back();
  return out;
}
}  // namespace
[[nodiscard]] cppan::Result<bool> isAliasCommand(std::string_view name, const cppan::Json& owned) {
  const OwnedMode mode = owned.is_null() ? OwnedMode::Null : OwnedMode::Other;
  return is_alias_impl(name, mode);
}
[[nodiscard]] cppan::Result<std::string> commandGroupTitle(std::string_view name, const cppan::Json& owned) {
  const OwnedMode mode = owned.is_null() ? OwnedMode::Null : OwnedMode::Other;
  return group_title_impl(name, mode);
}
[[nodiscard]] cppan::Result<std::vector<std::string>> hintAlternatives(const cppan::Json& hint) {
  return hint_alternatives_impl(hint);
}
[[nodiscard]] cppan::Result<cppan::Json> argumentCompletions(const cppan::Json& hint, std::string_view argumentText) {
  const auto parsed = hint_alternatives_impl(hint);
  if (!parsed.has_value()) return cppan::unexpected(parsed.error());
  std::vector<std::string> templates;
  for (const std::string& alternative : *parsed) {
    for (std::string& item : expand_template(alternative)) templates.push_back(std::move(item));
  }
  if (templates.empty()) return Json::array();
  const std::string trimmed = trim_ws(argumentText);
  std::vector<std::string> tokens;
  bool fresh_token = true;
  if (!trimmed.empty()) {
    tokens = split_nonempty(trimmed);
    fresh_token = ends_with_whitespace(argumentText);
  }
  struct Group {
    std::string value;
    std::string label;
    std::string example;
    int templates = 0;
    std::vector<std::string> next_tokens;
    bool terminal = false;
  };
  std::vector<Group> groups;
  for (const std::string& templ : templates) {
    const std::vector<std::string> template_tokens = split_nonempty(templ);
    if (template_tokens.empty()) continue;
    if (tokens.size() > template_tokens.size()) continue;
    bool matched = true;
    for (std::size_t index = 0; index < tokens.size(); ++index) {
      const std::string& candidate = template_tokens[index];
      if (is_placeholder(candidate)) { matched = false; break; }
      const bool complete_token = index < tokens.size() - 1 || fresh_token;
      if (complete_token) {
        if (lower_utf8(candidate) != lower_utf8(tokens[index])) { matched = false; break; }
      } else if (!lower_utf8(candidate).starts_with(lower_utf8(tokens[index]))) {
        matched = false;
        break;
      }
    }
    if (!matched) continue;
    const std::size_t complete_count = fresh_token ? tokens.size() : (tokens.empty() ? 0 : tokens.size() - 1);
    if (complete_count >= template_tokens.size()) continue;
    const std::string& next = template_tokens[complete_count];
    if (is_placeholder(next)) continue;
    std::string label;
    for (std::size_t i = 0; i <= complete_count; ++i) {
      if (i != 0) label.push_back(' ');
      label += template_tokens[i];
    }
    const bool more_tokens = complete_count + 1 < template_tokens.size();
    const std::string value = label + (more_tokens ? " " : "");
    Group* group = nullptr;
    for (Group& candidate_group : groups) if (candidate_group.value == value) { group = &candidate_group; break; }
    if (group == nullptr) {
      Group created;
      created.value = value;
      created.label = label;
      created.example = templ;
      created.templates = 0;
      created.terminal = !more_tokens;
      groups.push_back(std::move(created));
      group = &groups.back();
    }
    group->templates += 1;
    if (complete_count + 1 < template_tokens.size()) {
      const std::string& after = template_tokens[complete_count + 1];
      if (!is_placeholder(after)) group->next_tokens.push_back(after);
    }
  }
  const std::string typed = trim_ws(argumentText);
  Json::Array out;
  for (const Group& group : groups) {
    if (group.terminal && trim_ws(group.value) == typed) continue;
    std::optional<std::string> description;
    if (group.templates > 1) {
      std::vector<std::string> next_unique;
      for (const std::string& token : group.next_tokens) {
        if (std::find(next_unique.begin(), next_unique.end(), token) == next_unique.end()) next_unique.push_back(token);
      }
      if (!next_unique.empty() && next_unique.size() <= 4) {
        std::string joined;
        for (std::size_t i = 0; i < next_unique.size(); ++i) {
          if (i != 0) joined += " | ";
          joined += next_unique[i];
        }
        description = joined;
      }
    } else if (group.example != group.label) {
      description = group.example;
    }
    Json::Object object;
    object.emplace_back("value", Json::string(group.value));
    object.emplace_back("label", Json::string(group.label));
    if (description.has_value()) object.emplace_back("description", Json::string(*description));
    out.push_back(Json::object(std::move(object)));
  }
  return Json::array(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> toSlashCompletion(const cppan::Json& command) {
  if (command.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'name')"));
  }
  Json::Object out;
  out.emplace_back("name", copy_or_undefined(get(command, "name")));
  out.emplace_back("description", copy_or_undefined(get(command, "description")));
  const Json* hint = get(command, "hint");
  if (hint != nullptr) out.emplace_back("argumentHint", *hint);
  out.emplace_back("getArgumentCompletions", opaque_function());
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> piSkillsArgumentCompletions(const cppan::Json& skills, std::string_view argumentPrefix) {
  const auto items = skill_completions_impl(skills, argumentPrefix, "skills ", nullptr);
  if (!items.has_value()) return cppan::unexpected(items.error());
  Json::Array out;
  for (const Json& item : *items) out.push_back(item);
  return Json::array(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> skillArgumentCompletions(const cppan::Json& skills, std::string_view argumentPrefix,
                                                                  const cppan::Json& valuePrefix, const cppan::Json& subcommands) {
  const std::string prefix = js_value_string(&valuePrefix);
  const auto items = skill_completions_impl(skills, argumentPrefix, prefix, &subcommands);
  if (!items.has_value()) return cppan::unexpected(items.error());
  Json::Array out;
  for (const Json& item : *items) out.push_back(item);
  return Json::array(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> helpCommandCompletions(const cppan::Json& commands, std::string_view argumentPrefix,
                                                                const cppan::Json& owned) {
  if (has_whitespace(argumentPrefix)) return Json::array();
  std::string needle = trim_ws(argumentPrefix);
  while (!needle.empty() && needle.front() == '/') needle.erase(needle.begin());
  needle = lower_utf8(needle);
  if (commands.is_null() || !commands.is_array()) {
    return cppan::unexpected(type_error("commands is not iterable"));
  }
  const OwnedMode mode = owned.is_null() ? OwnedMode::Null : OwnedMode::Other;
  Json::Array out;
  for (const Json& command : commands.as_array()) {
    const Json* name_ptr = get(command, "name");
    const std::string name = name_ptr != nullptr && name_ptr->is_string() ? name_ptr->as_string() : js_value_string(name_ptr);
    const auto alias = is_alias_impl(name, mode);
    if (!alias.has_value()) return cppan::unexpected(alias.error());
    if (*alias) continue;
    if (!lower_utf8(name).starts_with(needle)) continue;
    Json::Object object;
    object.emplace_back("value", Json::string(name));
    object.emplace_back("label", Json::string("/" + name));
    object.emplace_back("description", copy_or_undefined(get(command, "description")));
    out.push_back(Json::object(std::move(object)));
  }
  return Json::array(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> helpEntry(const cppan::Json& command) {
  if (command.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'name')"));
  }
  return help_entry_impl(command);
}
[[nodiscard]] cppan::Result<cppan::Json> groupCommands(const cppan::Json& commands, const cppan::Json& options) {
  if (commands.is_null() || !commands.is_array()) {
    return cppan::unexpected(type_error("commands is not iterable"));
  }
  if (options.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'skills')"));
  }
  OwnedMode mode = OwnedMode::Undefined;
  const Json* owned = get(options, "owned");
  if (owned != nullptr) mode = owned->is_null() ? OwnedMode::Null : OwnedMode::Other;
  const Json* skills_option = get(options, "skills");
  const bool show_skills = !(skills_option != nullptr && skills_option->is_bool() && !skills_option->as_bool());
  std::map<std::string, std::vector<std::pair<std::string, Json>>> buckets;
  for (const Json& command : commands.as_array()) {
    const std::string name = js_value_string(get(command, "name"));
    const auto alias = is_alias_impl(name, mode);
    if (!alias.has_value()) return cppan::unexpected(alias.error());
    if (*alias) continue;
    const auto title = group_title_impl(name, mode);
    if (!title.has_value()) return cppan::unexpected(title.error());
    Json entry = help_entry_impl(command);
    const std::string sort_name = "/" + name;
    buckets[*title].emplace_back(sort_name, std::move(entry));
  }
  if (show_skills && buckets.find("Skills") == buckets.end()) {
    Json generic;
    Json::Object object;
    object.emplace_back("name", Json::string("/skill:<name>"));
    object.emplace_back("args", Json::string("[instructions]"));
    object.emplace_back("description", Json::string("Load a skill into the conversation"));
    generic = Json::object(std::move(object));
    buckets["Skills"].emplace_back("/skill:<name>", std::move(generic));
  }
  static constexpr std::string_view section_order[] = {"Terminal", "dsh-pi", "Skills", "Host"};
  Json::Array sections;
  for (const std::string_view title : section_order) {
    const auto found = buckets.find(std::string(title));
    if (found == buckets.end() || found->second.empty()) continue;
    auto entries = found->second;
    std::stable_sort(entries.begin(), entries.end(), [](const auto& left, const auto& right) {
      return left.first < right.first;
    });
    Json::Array entries_out;
    for (auto& [sort_name, entry] : entries) {
      (void)sort_name;
      entries_out.push_back(std::move(entry));
    }
    Json::Object section;
    section.emplace_back("title", Json::string(std::string(title)));
    section.emplace_back("entries", Json::array(std::move(entries_out)));
    sections.push_back(Json::object(std::move(section)));
  }
  return Json::array(std::move(sections));
}
[[nodiscard]] cppan::Result<cppan::Json> searchHelpCommands(const cppan::Json& commands, std::string_view query) {
  const std::string needle = lower_utf8(trim_ws(query));
  if (needle.empty()) return Json::array();
  if (commands.is_null() || !commands.is_array()) {
    return cppan::unexpected(type_error("commands is not iterable"));
  }
  Json::Array out;
  for (const Json& command : commands.as_array()) {
    const Json* name = get(command, "name");
    const Json* description = get(command, "description");
    const Json* hint = get(command, "hint");
    const std::string hint_text = hint == nullptr || hint->is_null() ? "" : js_value_string(hint);
    if (lower_utf8(js_value_string(name)).find(needle) == std::string::npos &&
        lower_utf8(js_value_string(description)).find(needle) == std::string::npos &&
        lower_utf8(hint_text).find(needle) == std::string::npos) continue;
    out.push_back(command);
  }
  return Json::array(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> findHelpCommand(const cppan::Json& commands, std::string_view query) {
  if (commands.is_null() || !commands.is_array()) {
    return cppan::unexpected(type_error("commands is not iterable"));
  }
  std::string name = trim_ws(query);
  while (!name.empty() && name.front() == '/') name.erase(name.begin());
  for (const Json& command : commands.as_array()) {
    const Json* candidate = get(command, "name");
    if (candidate != nullptr && candidate->is_string() && candidate->as_string() == name) return command;
  }
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<std::string> unknownCommandNotice(std::string_view commandLine, const cppan::Json& commands) {
  const std::string trimmed = trim_ws(commandLine);
  std::string first;
  if (!trimmed.empty()) {
    std::size_t cursor = 0;
    while (cursor < trimmed.size()) {
      std::size_t next = cursor;
      const auto cp = decode_utf8(trimmed, next);
      if (cp.has_value() && is_ws(*cp)) break;
      if (!cp.has_value()) { ++cursor; continue; }
      cursor = next;
    }
    first = trimmed.substr(0, cursor);
  }
  std::string typed = first;
  while (!typed.empty() && typed.front() == '/') typed.erase(typed.begin());
  if (commands.is_null() || !commands.is_array()) {
    return cppan::unexpected(type_error("commands is not iterable"));
  }
  std::vector<std::string> names;
  for (const Json& command : commands.as_array()) {
    const Json* name = get(command, "name");
    if (name != nullptr && name->is_string()) names.push_back(name->as_string());
  }
  const std::vector<std::string> suggestions = closest_matches(typed, names);
  std::string hint;
  if (suggestions.empty()) {
    hint = " Run /help to list commands.";
  } else {
    std::vector<std::string> display;
    for (const std::string& suggestion : suggestions) display.push_back("/" + suggestion);
    hint = " Did you mean " + join_choices(display) + "?";
  }
  return "Unknown command \"/" + typed + "\"." + hint;
}
[[nodiscard]] const cppan::Json& empty_slash_array() { static const cppan::Json value = cppan::Json::array(); return value; }
[[nodiscard]] const std::vector<std::string>& empty_slash_vector() { static const std::vector<std::string> value; return value; }
[[nodiscard]] bool isAliasCommandFast(std::string_view name, const cppan::Json& owned) {
  if (name.empty() && owned.is_null()) return false;
  const cppan::Result<bool> built = isAliasCommand(name, owned);
  if (!built.has_value()) throw built.error();
  return *built;
}
[[nodiscard]] std::string_view commandGroupTitleFast(std::string_view name, const cppan::Json& owned) {
  if (name.empty() && owned.is_null()) return "Host";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = commandGroupTitle(name, owned);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] const std::vector<std::string>* hintAlternativesFast(const cppan::Json& hint) {
  if (hint.is_string() && hint.as_string().empty()) return &empty_slash_vector();
  static thread_local std::vector<std::string> storage;
  const cppan::Result<std::vector<std::string>> built = hintAlternatives(hint);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* argumentCompletionsFast(const cppan::Json& hint, std::string_view argumentText) {
  if (hint.is_string() && hint.as_string() == "[on|off]" && argumentText.empty()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = argumentCompletions(cppan::Json::string("[on|off]"), "");
      return built.has_value() ? *built : cppan::Json::array();
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = argumentCompletions(hint, argumentText);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* toSlashCompletionFast(const cppan::Json& command) {
  if (command.is_object() && command.find("hint") == nullptr) {
    const cppan::Json* name = command.find("name");
    const cppan::Json* description = command.find("description");
    if (name != nullptr && name->is_string() && description != nullptr && description->is_string()) {
      static thread_local cppan::Json storage;
      storage = cppan::Json::object({{"name", *name}, {"description", *description},
          {"getArgumentCompletions", cppan::Json::object({{"$opaque", cppan::Json::string("function")}})}});
      return &storage;
    }
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = toSlashCompletion(command);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* piSkillsArgumentCompletionsFast(const cppan::Json& skills, std::string_view argumentPrefix) {
  if (skills.is_array() && skills.as_array().empty()) return &empty_slash_array();
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = piSkillsArgumentCompletions(skills, argumentPrefix);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* skillArgumentCompletionsFast(const cppan::Json& skills, std::string_view argumentPrefix,
                                                             const cppan::Json& valuePrefix, const cppan::Json& subcommands) {
  if (skills.is_array() && skills.as_array().empty()) return &empty_slash_array();
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = skillArgumentCompletions(skills, argumentPrefix, valuePrefix, subcommands);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* helpCommandCompletionsFast(const cppan::Json& commands, std::string_view argumentPrefix,
                                                            const cppan::Json& owned) {
  if (commands.is_array() && commands.as_array().empty()) return &empty_slash_array();
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = helpCommandCompletions(commands, argumentPrefix, owned);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* helpEntryFast(const cppan::Json& command) {
  if (command.is_object()) {
    const cppan::Json* name = command.find("name");
    const cppan::Json* description = command.find("description");
    if (name != nullptr && name->is_string() && description != nullptr && description->is_string()) {
      static thread_local cppan::Json storage;
      storage = cppan::Json::object({{"name", cppan::Json::string("/" + name->as_string())},
          {"args", cppan::Json::string("")}, {"description", *description}});
      return &storage;
    }
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = helpEntry(command);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* groupCommandsFast(const cppan::Json& commands, const cppan::Json& options) {
  bool simple = options.is_object() && options.find("owned") == nullptr && options.find("skills") == nullptr &&
      commands.is_array();
  if (simple) {
    for (const cppan::Json& command : commands.as_array()) {
      if (!command.is_object() || command.as_object().size() != 2) { simple = false; break; }
      const cppan::Json* name = command.find("name");
      const cppan::Json* desc = command.find("description");
      if (name == nullptr || !name->is_string() || desc == nullptr || !desc->is_string()) { simple = false; break; }
    }
  }
  static thread_local cppan::Json storage;
  static thread_local bool valid = false;
  static thread_local std::vector<std::pair<std::string, std::string>> key;
  if (simple) {
    bool match = valid && key.size() == commands.as_array().size();
    if (match) {
      for (std::size_t i = 0; i < key.size(); ++i) {
        const cppan::Json& command = commands.as_array()[i];
        if (key[i].first != command.find("name")->as_string() ||
            key[i].second != command.find("description")->as_string()) { match = false; break; }
      }
    }
    if (match) return &storage;
    const cppan::Result<cppan::Json> built = groupCommands(commands, options);
    if (!built.has_value()) throw built.error();
    storage = *built;
    key.clear();
    for (const cppan::Json& command : commands.as_array()) {
      key.emplace_back(command.find("name")->as_string(), command.find("description")->as_string());
    }
    valid = true;
    return &storage;
  }
  const cppan::Result<cppan::Json> built = groupCommands(commands, options);
  if (!built.has_value()) throw built.error();
  storage = *built;
  valid = false;
  return &storage;
}
[[nodiscard]] const cppan::Json* searchHelpCommandsFast(const cppan::Json& commands, std::string_view query) {
  if (query.empty()) return &empty_slash_array();
  if (commands.is_array() && commands.as_array().empty()) return &empty_slash_array();
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = searchHelpCommands(commands, query);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* findHelpCommandFast(const cppan::Json& commands, std::string_view query) {
  if (commands.is_array() && commands.as_array().empty()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = findHelpCommand(commands, query);
  if (!built.has_value()) throw built.error();
  storage = *built;
  if (storage.is_object() && storage.as_object().size() == 1 && storage.find("$opaque") != nullptr) return nullptr;
  return &storage;
}
[[nodiscard]] std::string_view unknownCommandNoticeFast(std::string_view commandLine, const cppan::Json& commands) {
  if (commandLine.empty() && commands.is_array() && commands.as_array().empty()) {
    return "Unknown command \"/\". Run /help to list commands.";
  }
  static thread_local std::string storage;
  const cppan::Result<std::string> built = unknownCommandNotice(commandLine, commands);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
}  // namespace slash
