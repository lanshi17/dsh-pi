// Port of src.terminal.components.transcript.transcript (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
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
module transcript;
namespace transcript {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] bool is_ws_cp(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::optional<char32_t> next_cp(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                          : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) { ++index; return static_cast<char32_t>(first); }
  char32_t cp = length == 1 ? static_cast<char32_t>(first)
              : static_cast<char32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t off = 0; off < length; ++off) {
    const unsigned char next = static_cast<unsigned char>(text[index + off]);
    if (off > 0 && (next & 0xC0) != 0x80) { ++index; return static_cast<char32_t>(first); }
    if (off > 0) cp = (cp << 6) | static_cast<char32_t>(next & 0x3F);
  }
  index += length;
  return cp;
}
[[nodiscard]] std::string encode_utf8(char32_t cp) {
  std::string out;
  if (cp < 0x80) out.push_back(static_cast<char>(cp));
  else if (cp < 0x800) {
    out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else if (cp < 0x10000) {
    out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else {
    out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  }
  return out;
}
[[nodiscard]] char32_t lower_cp(char32_t cp) {
  if (cp >= 'A' && cp <= 'Z') return cp + 32;
  if (cp >= 0xC0 && cp <= 0xDE && cp != 0xD7) return cp + 32;
  if ((cp >= 0x100 && cp <= 0x137) || (cp >= 0x14A && cp <= 0x177)) return (cp % 2 == 0) ? cp + 1 : cp;
  if (cp >= 0x391 && cp <= 0x3A9 && cp != 0x3A2) return cp + 32;
  if (cp >= 0x410 && cp <= 0x42F) return cp + 32;
  if (cp >= 0x400 && cp <= 0x40F) return cp + 80;
  return cp;
}
[[nodiscard]] std::string trim_js(std::string_view text) {
  std::size_t start = 0, end = text.size();
  while (start < end) {
    std::size_t probe = start;
    const auto cp = next_cp(text, probe);
    if (!cp.has_value() || !is_ws_cp(static_cast<std::uint32_t>(*cp))) break;
    start = probe;
  }
  while (end > start) {
    std::size_t begin = end - 1;
    while (begin > start && (static_cast<unsigned char>(text[begin]) & 0xC0) == 0x80) --begin;
    std::size_t probe = begin;
    const auto cp = next_cp(text, probe);
    if (!cp.has_value() || probe != end || !is_ws_cp(static_cast<std::uint32_t>(*cp))) break;
    end = begin;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::string lower_js(std::string_view text) {
  std::string out;
  std::size_t index = 0;
  while (index < text.size()) {
    const auto cp = next_cp(text, index);
    if (!cp.has_value()) break;
    out += encode_utf8(lower_cp(*cp));
  }
  return out;
}
[[nodiscard]] char ascii_lower(char ch) {
  return ch >= 'A' && ch <= 'Z' ? static_cast<char>(ch + 32) : ch;
}
[[nodiscard]] bool starts_ci(std::string_view text, std::string_view needle) {
  if (needle.size() > text.size()) return false;
  for (std::size_t i = 0; i < needle.size(); ++i) {
    if (ascii_lower(text[i]) != ascii_lower(needle[i])) return false;
  }
  return true;
}
[[nodiscard]] bool contains_line_terminator(std::string_view text) {
  std::size_t index = 0;
  while (index < text.size()) {
    const auto cp = next_cp(text, index);
    if (!cp.has_value()) break;
    if (*cp == 0x0A || *cp == 0x0D || *cp == 0x2028 || *cp == 0x2029) return true;
  }
  return false;
}
[[nodiscard]] bool zero_width_cp(char32_t cp) {
  const std::uint32_t value = static_cast<std::uint32_t>(cp);
  if (value <= 0x1F || (value >= 0x7F && value <= 0x9F)) return true;
  if ((value >= 0x0300 && value <= 0x036F) || (value >= 0x1AB0 && value <= 0x1AFF) ||
      (value >= 0x1DC0 && value <= 0x1DFF) || (value >= 0x20D0 && value <= 0x20FF) ||
      (value >= 0xFE00 && value <= 0xFE0F) || (value >= 0xFE20 && value <= 0xFE2F)) return true;
  if ((value >= 0x200B && value <= 0x200F) || (value >= 0x202A && value <= 0x202E) ||
      (value >= 0x2060 && value <= 0x206F) || value == 0xFEFF) return true;
  return false;
}
[[nodiscard]] bool visible_width_zero(std::string_view text) {
  std::size_t index = 0;
  while (index < text.size()) {
    const unsigned char first = static_cast<unsigned char>(text[index]);
    if (first == 0x1B) {
      if (index + 1 >= text.size()) { ++index; continue; }
      const char kind = text[index + 1];
      if (kind == '[') {
        std::size_t pos = index + 2;
        while (pos < text.size() && (static_cast<unsigned char>(text[pos]) < 0x40 ||
                                     static_cast<unsigned char>(text[pos]) > 0x7E)) ++pos;
        index = pos < text.size() ? pos + 1 : pos;
        continue;
      }
      if (kind == ']') {
        std::size_t pos = index + 2;
        bool closed = false;
        while (pos < text.size()) {
          if (static_cast<unsigned char>(text[pos]) == 0x07) { ++pos; closed = true; break; }
          if (static_cast<unsigned char>(text[pos]) == 0x1B && pos + 1 < text.size() && text[pos + 1] == '\\') {
            pos += 2;
            closed = true;
            break;
          }
          ++pos;
        }
        index = closed ? pos : text.size();
        continue;
      }
      if (kind == 'P' || kind == '_' || kind == 'X' || kind == '^') {
        std::size_t pos = index + 2;
        while (pos + 1 < text.size()) {
          if (static_cast<unsigned char>(text[pos]) == 0x1B && text[pos + 1] == '\\') { pos += 2; break; }
          ++pos;
        }
        index = pos >= text.size() ? text.size() : pos;
        continue;
      }
      index += 2;
      continue;
    }
    const std::size_t begin = index;
    const auto cp = next_cp(text, index);
    if (!cp.has_value()) break;
    (void)begin;
    if (zero_width_cp(*cp)) continue;
    return false;
  }
  return true;
}
[[nodiscard]] bool js_truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0 && !std::isnan(value->as_number());
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (result.ec == std::errc()) return std::string(buffer, result.ptr);
  return "NaN";
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_string()) return value->as_string();
  if (value->is_number()) return js_number(value->as_number());
  if (value->is_array()) {
    std::string out;
    for (std::size_t i = 0; i < value->as_array().size(); ++i) {
      if (i != 0) out.push_back(',');
      const Json& item = value->as_array()[i];
      if (item.is_null()) continue;
      out += js_string(&item);
    }
    return out;
  }
  return "[object Object]";
}
[[nodiscard]] bool matches_value(const Json* value, const std::string& needle) {
  if (value == nullptr || value->is_null()) return false;
  if (!value->is_string()) return false;
  return lower_js(value->as_string()).find(needle) != std::string::npos;
}
[[nodiscard]] const Json* read_field(const Json& card, const char* key) {
  if (card.is_null()) {
    std::string message = "Cannot read properties of null (reading '";
    message += key;
    message += "')";
    throw type_error(std::move(message));
  }
  return card.is_object() ? card.find(key) : nullptr;
}
[[nodiscard]] bool match_card_field_checked(const Json& card, const char* key, const std::string& needle) {
  const Json* value = read_field(card, key);
  if (value != nullptr && !value->is_null() && !value->is_string()) {
    throw type_error("(value ?? \"\").toLowerCase is not a function");
  }
  return matches_value(value, needle);
}
}  // namespace
[[nodiscard]] cppan::Result<std::vector<std::string>> collapseBlankLines(const cppan::Json& lines) {
  std::vector<std::string> result;
  bool previous_blank = false;
  const auto process = [&](std::string_view line) {
    const std::string trimmed = trim_js(line);
    const bool blank = visible_width_zero(trimmed);
    if (blank && previous_blank) return;
    result.emplace_back(line);
    previous_blank = blank;
  };
  if (lines.is_array()) {
    for (const Json& item : lines.as_array()) {
      if (item.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'trim')"));
      if (!item.is_string()) return cppan::unexpected(type_error("line.trim is not a function"));
      process(item.as_string());
    }
  } else if (lines.is_string()) {
    const std::string& text = lines.as_string();
    std::size_t index = 0;
    while (index < text.size()) {
      const std::size_t begin = index;
      const auto cp = next_cp(text, index);
      if (!cp.has_value()) break;
      (void)cp;
      process(std::string_view(text).substr(begin, index - begin));
    }
  } else {
    return cppan::unexpected(type_error("lines is not iterable"));
  }
  return result;
}
[[nodiscard]] cppan::Result<cppan::Json> validateToolCardQuery(std::string_view query) {
  const std::string trimmed = trim_js(query);
  if (!starts_ci(trimmed, "turn:")) return opaque_undefined();
  const std::string_view rest = std::string_view(trimmed).substr(5);
  if (contains_line_terminator(rest)) return opaque_undefined();
  const std::string value = trim_js(rest);
  if (value.empty()) return Json::string("turn: needs a number, e.g. /tool turn:3");
  bool all_digits = !value.empty();
  bool nonzero = false;
  for (char ch : value) {
    if (ch < '0' || ch > '9') { all_digits = false; break; }
    if (ch != '0') nonzero = true;
  }
  if (!all_digits || !nonzero) {
    return Json::string("Invalid turn \"" + value + "\"; use a positive number, e.g. /tool turn:3");
  }
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<bool> matchesToolCardFilter(const cppan::Json& card, const cppan::Json& filter, const cppan::Json& query) {
  const bool is_filter = filter.is_string();
  const std::string filter_text = is_filter ? filter.as_string() : "";
  try {
    if (is_filter && filter_text == "hidden") {
      const Json* visibility = read_field(card, "visibility");
      const bool hidden = visibility != nullptr && visibility->is_string() && visibility->as_string() == "hidden";
      if (!hidden) return false;
    }
    if (is_filter && filter_text == "running") {
      const Json* has_result = read_field(card, "hasResult");
      if (js_truthy(has_result)) return false;
    }
    if (is_filter && filter_text == "ok") {
      const Json* has_result = read_field(card, "hasResult");
      if (!js_truthy(has_result)) return false;
      const Json* is_error = read_field(card, "isError");
      if (js_truthy(is_error)) return false;
    }
    if (is_filter && filter_text == "failed") {
      const Json* is_error = read_field(card, "isError");
      if (!js_truthy(is_error)) return false;
    }
    if (query.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'trim')"));
    if (!query.is_string()) return cppan::unexpected(type_error("query.trim is not a function"));
    const std::string trimmed = trim_js(query.as_string());
    const char* field_name = nullptr;
    std::string rest;
    if (starts_ci(trimmed, "name:")) { field_name = "name"; rest = trimmed.substr(5); }
    else if (starts_ci(trimmed, "title:")) { field_name = "title"; rest = trimmed.substr(6); }
    else if (starts_ci(trimmed, "error:")) { field_name = "error"; rest = trimmed.substr(6); }
    else if (starts_ci(trimmed, "turn:")) { field_name = "turn"; rest = trimmed.substr(5); }
    if (field_name != nullptr && contains_line_terminator(rest)) field_name = nullptr;
    const std::string needle = lower_js(field_name != nullptr ? trim_js(rest) : trimmed);
    if (needle.empty()) return true;
    if (field_name != nullptr && std::string_view(field_name) == "name") return match_card_field_checked(card, "name", needle);
    if (field_name != nullptr && std::string_view(field_name) == "title") return match_card_field_checked(card, "title", needle);
    if (field_name != nullptr && std::string_view(field_name) == "error") return match_card_field_checked(card, "errorLabel", needle);
    if (field_name != nullptr && std::string_view(field_name) == "turn") {
      const Json* turn = read_field(card, "turn");
      if (turn == nullptr) return false;
      return js_string(turn) == needle;
    }
    if (match_card_field_checked(card, "title", needle)) return true;
    if (match_card_field_checked(card, "name", needle)) return true;
    return match_card_field_checked(card, "errorLabel", needle);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace transcript
