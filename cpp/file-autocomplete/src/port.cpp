// Port of src.terminal.chat.composer.file-autocomplete (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module file_autocomplete;
namespace file_autocomplete {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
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
[[nodiscard]] std::string slice_prefix_utf16(std::string_view text, double end_value) {
  const std::size_t length = utf16_length(text);
  double end = std::trunc(end_value);
  if (std::isnan(end)) end = 0.0;
  std::size_t limit = 0;
  if (end < 0.0) {
    const double candidate = static_cast<double>(length) + end;
    limit = candidate > 0.0 ? static_cast<std::size_t>(candidate) : 0;
  } else {
    limit = end >= static_cast<double>(length) ? length : static_cast<std::size_t>(end);
  }
  std::size_t cursor = 0;
  std::size_t consumed = 0;
  std::size_t end_byte = 0;
  while (cursor < text.size()) {
    const std::size_t begin = cursor;
    std::size_t next = begin;
    const auto cp = decode_utf8(text, next);
    const std::size_t width = !cp.has_value() ? 1 : (*cp > 0xFFFF ? 2 : 1);
    if (!cp.has_value()) next = begin + 1;
    if (consumed + width > limit) break;
    consumed += width;
    cursor = next;
    end_byte = cursor;
  }
  return std::string(text.substr(0, end_byte));
}
[[nodiscard]] bool previous_is_whitespace(std::string_view text, std::size_t pos) {
  if (pos == 0) return true;
  std::size_t start = pos - 1;
  while (start > 0 && (static_cast<unsigned char>(text[start]) & 0xC0) == 0x80) --start;
  std::size_t probe = start;
  const auto cp = decode_utf8(text, probe);
  if (!cp.has_value() || probe != pos) return false;
  return is_ws(*cp);
}
[[nodiscard]] bool has_whitespace_after(std::string_view text, std::size_t pos) {
  std::size_t cursor = pos;
  while (cursor < text.size()) {
    std::size_t next = cursor;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { ++cursor; continue; }
    if (is_ws(*cp)) return true;
    cursor = next;
  }
  return false;
}
[[nodiscard]] bool has_quote_after(std::string_view text, std::size_t pos) {
  return text.find('"', pos) != std::string_view::npos;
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
[[nodiscard]] std::string value_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_string()) return value->as_string();
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_integer()) return std::to_string(value->as_int());
  if (value->is_number()) return js_number(value->as_number());
  return "[object Object]";
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> activeAtToken(std::string_view line, double cursorCol) {
  const std::string before = slice_prefix_utf16(line, cursorCol);
  for (std::size_t pos = 0; pos + 1 < before.size(); ++pos) {
    if (before[pos] != '@' || before[pos + 1] != '"') continue;
    if (!previous_is_whitespace(before, pos)) continue;
    if (has_quote_after(before, pos + 2)) continue;
    Json::Object out;
    out.emplace_back("prefix", Json::string(before.substr(pos)));
    out.emplace_back("query", Json::string(before.substr(pos + 2)));
    out.emplace_back("quoted", Json::boolean(true));
    return Json::object(std::move(out));
  }
  for (std::size_t pos = 0; pos < before.size(); ++pos) {
    if (before[pos] != '@') continue;
    if (!previous_is_whitespace(before, pos)) continue;
    if (has_whitespace_after(before, pos + 1)) continue;
    Json::Object out;
    out.emplace_back("prefix", Json::string(before.substr(pos)));
    out.emplace_back("query", Json::string(before.substr(pos + 1)));
    out.emplace_back("quoted", Json::boolean(false));
    return Json::object(std::move(out));
  }
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<cppan::Json> formatFileMention(const cppan::Json& candidate, bool preserveQuote) {
  if (candidate.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'kind')"));
  }
  const Json* kind = get(candidate, "kind");
  const Json* path = get(candidate, "path");
  std::string value = value_string(path);
  if (kind != nullptr && kind->is_string() && kind->as_string() == "directory") value.push_back('/');
  std::size_t cursor = 0;
  bool quoted = preserveQuote;
  while (cursor < value.size()) {
    std::size_t next = cursor;
    const auto cp = decode_utf8(value, next);
    if (!cp.has_value()) { ++cursor; continue; }
    if (*cp <= 0x1F || (*cp >= 0x7F && *cp <= 0x9F) || *cp == '"') return opaque_undefined();
    if (is_ws(*cp)) quoted = true;
    cursor = next;
  }
  if (!quoted) return Json::string("@" + value);
  return Json::string("@\"" + value + "\"");
}
[[nodiscard]] bool is_undefined_marker(const cppan::Json& value) {
  if (!value.is_object() || value.as_object().size() != 1) return false;
  const cppan::Json* marker = value.find("$opaque");
  return marker != nullptr && marker->is_string() && marker->as_string() == "undefined";
}
[[nodiscard]] const cppan::Json* activeAtTokenFast(std::string_view line, double cursorCol) {
  if (line.empty()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = activeAtToken(line, cursorCol);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
[[nodiscard]] FileMentionFast formatFileMentionFast(const cppan::Json& candidate, bool preserveQuote) {
  if (candidate.is_null()) throw type_error("Cannot read properties of null (reading 'kind')");
  static thread_local std::string storage;
  if (candidate.is_object() && !preserveQuote) {
    const cppan::Json* kind = get(candidate, "kind");
    const cppan::Json* path = get(candidate, "path");
    const bool directory = kind != nullptr && kind->is_string() && kind->as_string() == "directory";
    if (!directory && path != nullptr && path->is_string()) {
      const std::string& value = path->as_string();
      bool plain = true;
      for (const char ch : value) {
        const unsigned char byte = static_cast<unsigned char>(ch);
        if (byte <= 0x1F || byte == 0x7F || byte == '"' || byte == ' ') { plain = false; break; }
      }
      if (plain) {
        storage.clear();
        storage.reserve(value.size() + 1);
        storage.push_back('@');
        storage.append(value);
        return FileMentionFast{true, storage};
      }
    }
  }
  const cppan::Result<cppan::Json> built = formatFileMention(candidate, preserveQuote);
  if (!built.has_value()) throw built.error();
  if (is_undefined_marker(*built)) return FileMentionFast{false, {}};
  if (!built->is_string()) return FileMentionFast{false, {}};
  storage = built->as_string();
  return FileMentionFast{true, storage};
}
}  // namespace file_autocomplete
