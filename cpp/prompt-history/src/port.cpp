// Port of src.terminal.chat.composer.prompt-history (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module prompt_history;
namespace prompt_history {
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
[[nodiscard]] std::optional<double> to_number(const Json& value) {
  switch (value.kind()) {
    case Json::Kind::Null: return 0.0;
    case Json::Kind::Bool: return value.as_bool() ? 1.0 : 0.0;
    case Json::Kind::Int:
    case Json::Kind::Real: return value.as_number();
    case Json::Kind::String:
    case Json::Kind::Array:
    case Json::Kind::Object: return std::nullopt;
  }
  return std::nullopt;
}
[[nodiscard]] bool history_strings(const Json& history, std::vector<std::string>& out) {
  if (!history.is_array()) return false;
  out.reserve(history.as_array().size());
  for (const Json& item : history.as_array()) {
    if (!item.is_string()) return false;
    out.push_back(item.as_string());
  }
  return true;
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
}  // namespace
[[nodiscard]] cppan::Result<std::vector<std::string>> rememberPrompt(const cppan::Json& history,
                                                                    std::string_view text,
                                                                    const cppan::Json& limit) {
  std::vector<std::string> entries;
  if (!history_strings(history, entries)) return cppan::unexpected(type_error("history is not iterable"));
  const std::string trimmed = trim_ws(text);
  if (trimmed.empty()) return entries;
  if (!entries.empty() && entries[0] == trimmed) return entries;
  std::vector<std::string> next;
  next.push_back(trimmed);
  for (const std::string& entry : entries) {
    if (entry != trimmed) next.push_back(entry);
  }
  const auto numeric = to_number(limit);
  if (!numeric.has_value()) return cppan::unexpected(type_error("limit is not a number"));
  const std::size_t count = *numeric > 1.0 ? static_cast<std::size_t>(std::trunc(*numeric)) : 1;
  if (next.size() > count) next.resize(count);
  return next;
}
[[nodiscard]] cppan::Result<double> promptHistoryPosition(const cppan::Json& history,
                                                          std::string_view text) {
  std::vector<std::string> entries;
  if (!history_strings(history, entries)) return cppan::unexpected(type_error("history.indexOf is not a function"));
  for (std::size_t index = 0; index < entries.size(); ++index) {
    if (entries[index] == text) return static_cast<double>(index + 1);
  }
  return 0.0;
}
[[nodiscard]] cppan::Result<std::vector<std::string>> filterPromptHistory(const cppan::Json& history,
                                                                         std::string_view query) {
  std::vector<std::string> entries;
  if (!history_strings(history, entries)) return cppan::unexpected(type_error("history.filter is not a function"));
  const std::string needle = lower_ascii(trim_ws(query));
  if (needle.empty()) return entries;
  std::vector<std::string> result;
  for (const std::string& entry : entries) {
    if (lower_ascii(entry).find(needle) != std::string::npos) result.push_back(entry);
  }
  return result;
}
}  // namespace prompt_history
