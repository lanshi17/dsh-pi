// Port of src.terminal.chat.composer.agent-completions (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module agent_completions;
namespace agent_completions {
namespace {
using cppan::Json;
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
  index += length; return cp;
}
[[nodiscard]] std::string trim_ws(std::string_view text) {
  std::size_t start = 0;
  while (start < text.size()) {
    std::size_t next = start;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    start = next;
  }
  std::size_t cursor = start, end = start;
  while (cursor < text.size()) {
    std::size_t next = cursor;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { end = text.size(); break; }
    if (!is_ws(*cp)) end = next;
    cursor = next;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] char ascii_lower(char value) {
  return value >= 'A' && value <= 'Z' ? static_cast<char>(value - 'A' + 'a') : value;
}
[[nodiscard]] std::string lower_ascii(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  for (const char ch : text) out.push_back(ascii_lower(ch));
  return out;
}
[[nodiscard]] const Json* field(const Json* value, std::string_view name) {
  return value != nullptr && value->is_object() ? value->find(name) : nullptr;
}
[[nodiscard]] std::string text_of(const Json* value) {
  if (value == nullptr) return "undefined";
  switch (value->kind()) {
    case Json::Kind::Null: return "null";
    case Json::Kind::Bool: return value->as_bool() ? "true" : "false";
    case Json::Kind::Int: return std::to_string(value->as_int());
    case Json::Kind::Real: return std::to_string(value->as_real());
    case Json::Kind::String: return value->as_string();
    case Json::Kind::Array:
    case Json::Kind::Object: return "[object Object]";
  }
  return "undefined";
}
[[nodiscard]] std::string short_id(const Json& row) {
  std::string value = text_of(field(&row, "id"));
  if (value.size() <= 12) return value;
  return value.substr(0, 12);
}
[[nodiscard]] std::string target_name(const Json& row) {
  for (const std::string_view key : {"path", "name", "label"}) {
    const Json* value = field(&row, key);
    if (value != nullptr && !value->is_null()) return text_of(value);
  }
  return short_id(row);
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> subagentTargetCompletions(const cppan::Json& rows,
                                                                  std::string_view verb,
                                                                  std::string_view partial) {
  if (!rows.is_array()) return cppan::unexpected(type_error("rows is not iterable"));
  const std::string trimmed = trim_ws(partial);
  if (trimmed != partial || trimmed.find(' ') != std::string::npos) return Json::array();
  const std::string needle = lower_ascii(trimmed);
  struct Match {
    std::string name;
    const Json* row;
  };
  std::vector<Match> matches;
  for (const Json& row : rows.as_array()) {
    if (row.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'path')"));
    const Json* kind = field(&row, "kind");
    if (kind != nullptr && !(kind->is_string() && kind->as_string() == "child")) continue;
    const std::string name = target_name(row);
    if (name.empty()) continue;
    if (std::any_of(matches.begin(), matches.end(), [&](const Match& item) { return item.name == name; })) continue;
    if (!needle.empty() && !lower_ascii(name).starts_with(needle)) continue;
    matches.push_back(Match{name, &row});
  }
  std::sort(matches.begin(), matches.end(), [](const Match& left, const Match& right) {
    return left.name < right.name;
  });
  if (matches.size() > 20) matches.resize(20);
  Json::Array suggestions;
  for (const Match& match : matches) {
    const Json* activity_value = field(match.row, "activity");
    const std::string activity = activity_value == nullptr || activity_value->is_null()
                                     ? "unknown" : text_of(activity_value);
    const Json* mode_value = field(match.row, "mode");
    const std::string mode = mode_value == nullptr ? "" : " · " + text_of(mode_value);
    Json::Object suggestion;
    suggestion.emplace_back("value", Json::string(std::string(verb) + " " + match.name + " "));
    suggestion.emplace_back("label", Json::string(match.name));
    suggestion.emplace_back("description", Json::string(activity + mode + " · " + short_id(*match.row)));
    suggestions.push_back(Json::object(std::move(suggestion)));
  }
  return Json::array(std::move(suggestions));
}
}  // namespace agent_completions
