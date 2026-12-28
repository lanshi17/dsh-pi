// Port of src.terminal.chat.session.save-request (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module save_request;
namespace save_request {
namespace {
using cppan::Json;
constexpr std::string_view kUsage =
    "Usage: /save [--turn <n> | --view] [--json | --json-doc] [--code[:<n>|<lang>]] [--force] [path]";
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
[[nodiscard]] bool is_digit(char ch) { return ch >= '0' && ch <= '9'; }
[[nodiscard]] bool all_digits(std::string_view text) {
  if (text.empty()) return false;
  for (const char ch : text) if (!is_digit(ch)) return false;
  return true;
}
[[nodiscard]] std::optional<double> positive_digits(std::string_view digits) {
  if (!all_digits(digits)) return std::nullopt;
  std::size_t index = 0;
  while (index < digits.size() && digits[index] == '0') ++index;
  if (index == digits.size()) return std::nullopt;
  const std::string_view significant = digits.substr(index);
  constexpr std::string_view maximum = "9007199254740991";
  if (significant.size() > maximum.size()) return std::nullopt;
  if (significant.size() == maximum.size() && significant > maximum) return std::nullopt;
  double value = 0;
  for (const char ch : significant) value = value * 10.0 + static_cast<double>(ch - '0');
  return value;
}
[[nodiscard]] bool whitespace_at(std::string_view text, std::size_t index) {
  if (index >= text.size()) return false;
  std::size_t next = index;
  const auto cp = decode_utf8(text, next);
  return cp.has_value() && is_ws(*cp);
}
[[nodiscard]] bool separated(std::string_view rest, std::size_t length) {
  return length == rest.size() || whitespace_at(rest, length);
}
[[nodiscard]] std::size_t non_ws_end(std::string_view text, std::size_t index) {
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { ++index; continue; }
    if (is_ws(*cp)) break;
    index = next;
  }
  return index;
}
[[nodiscard]] Json error_json() {
  Json::Object object;
  object.emplace_back("error", Json::string(std::string(kUsage)));
  return Json::object(std::move(object));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> parseSaveRequest(std::string_view raw) {
  std::string rest = trim_ws(raw);
  std::optional<double> turn;
  bool view = false;
  std::optional<std::string> format;
  bool code = false;
  std::string code_selector;
  bool force = false;
  while (rest.starts_with('-')) {
    if (rest.starts_with("--turn")) {
      if (!separated(rest, 6)) return error_json();
      std::size_t position = skip_ws(rest, 6);
      const std::size_t count_end = non_ws_end(rest, position);
      const std::string_view count = std::string_view(rest).substr(position, count_end - position);
      const auto parsed = positive_digits(count);
      if (view || turn.has_value() || !parsed.has_value()) return error_json();
      turn = *parsed;
      rest = trim_ws(std::string_view(rest).substr(skip_ws(rest, count_end)));
      continue;
    }
    if (rest == "--view" || rest.starts_with("--view ")) {
      if (view || turn.has_value()) return error_json();
      view = true;
      rest = trim_ws(std::string_view(rest).substr(6));
      continue;
    }
    if (rest.starts_with("--json-doc") || rest.starts_with("--json-object")) {
      const std::size_t prefix = rest.starts_with("--json-doc") ? 10 : 13;
      if (separated(rest, prefix)) {
        if (format.has_value()) return error_json();
        format = "json";
        rest = trim_ws(std::string_view(rest).substr(prefix));
        continue;
      }
    }
    if (rest.starts_with("--jsonl") || rest.starts_with("--json")) {
      const std::size_t prefix = rest.starts_with("--jsonl") ? 7 : 6;
      if (separated(rest, prefix)) {
        if (format.has_value()) return error_json();
        format = "jsonl";
        rest = trim_ws(std::string_view(rest).substr(prefix));
        continue;
      }
    }
    if (rest.starts_with("--code")) {
      if (rest.size() == 6 || whitespace_at(rest, 6)) {
        if (code) return error_json();
        code = true;
        code_selector = "";
        rest = trim_ws(std::string_view(rest).substr(6));
        continue;
      }
      if (rest[6] == ':' || rest[6] == '=') {
        if (code) return error_json();
        const std::size_t selector_end = non_ws_end(rest, 7);
        const std::string_view selector = std::string_view(rest).substr(7, selector_end - 7);
        if (selector_end < rest.size() && !whitespace_at(rest, selector_end)) return error_json();
        if (all_digits(selector) && !positive_digits(selector).has_value()) return error_json();
        code = true;
        code_selector = selector;
        rest = trim_ws(std::string_view(rest).substr(selector_end));
        continue;
      }
    }
    if (rest.starts_with("--force") || rest.starts_with("-f")) {
      const std::size_t prefix = rest.starts_with("--force") ? 7 : 2;
      if (separated(rest, prefix)) {
        if (force) return error_json();
        force = true;
        rest = trim_ws(std::string_view(rest).substr(prefix));
        continue;
      }
    }
    break;
  }
  if (code && (turn.has_value() || view || format.has_value())) return error_json();
  Json::Object object;
  if (turn.has_value()) object.emplace_back("turn", Json::real(*turn));
  if (view) object.emplace_back("view", Json::boolean(true));
  if (format.has_value()) object.emplace_back("format", Json::string(*format));
  if (code) {
    object.emplace_back("code", Json::boolean(true));
    object.emplace_back("codeSelector", Json::string(code_selector));
  }
  if (force) object.emplace_back("force", Json::boolean(true));
  object.emplace_back("path", Json::string(rest));
  return Json::object(std::move(object));
}
}  // namespace save_request
