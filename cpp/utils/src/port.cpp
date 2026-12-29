// Port of src.shared.text.utils (ts) as a C++20 module implementation unit; implementation targets C++23.
module;
#include <cerrno>
#include <charconv>
#include <climits>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <optional>
#include <pwd.h>
#include <signal.h>
#include <string>
#include <string_view>
#include <unistd.h>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
#include "cppan/utils_support.hpp"
module utils;
namespace utils {
namespace {
using cppan::Json;
[[nodiscard]] char ascii_lower(char value) {
  return value >= 'A' && value <= 'Z' ? static_cast<char>(value - 'A' + 'a') : value;
}
[[nodiscard]] bool is_js_whitespace(std::uint32_t cp) {
  switch (cp) {
    case 0x09: case 0x0A: case 0x0B: case 0x0C: case 0x0D: case 0x20: case 0xA0:
    case 0x1680: case 0x2028: case 0x2029: case 0x202F: case 0x205F: case 0x3000: case 0xFEFF:
      return true;
    default: return cp >= 0x2000 && cp <= 0x200A;
  }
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
[[nodiscard]] std::string trim_whitespace(std::string_view raw) {
  std::size_t start = 0;
  while (start < raw.size()) {
    std::size_t next = start;
    const auto cp = decode_utf8(raw, next);
    if (!cp.has_value() || !is_js_whitespace(*cp)) break;
    start = next;
  }
  std::size_t cursor = start;
  std::size_t end = start;
  while (cursor < raw.size()) {
    std::size_t next = cursor;
    const auto cp = decode_utf8(raw, next);
    if (!cp.has_value()) { end = raw.size(); break; }
    if (!is_js_whitespace(*cp)) end = next;
    cursor = next;
  }
  return std::string(raw.substr(start, end - start));
}
[[nodiscard]] std::optional<std::string> env_trimmed(const char* name) {
  const char* raw = std::getenv(name);
  if (raw == nullptr) return std::nullopt;
  std::string trimmed = trim_whitespace(std::string_view(raw));
  if (trimmed.empty()) return std::nullopt;
  return trimmed;
}
[[nodiscard]] std::string home_directory() {
  if (const auto home = env_trimmed("HOME"); home.has_value()) return *home;
  if (const auto profile = env_trimmed("USERPROFILE"); profile.has_value()) return *profile;
#if !defined(_WIN32)
  if (const struct passwd* entry = ::getpwuid(::getuid());
      entry != nullptr && entry->pw_dir != nullptr) return std::string(entry->pw_dir);
#endif
  return std::string{};
}
[[nodiscard]] bool truthy(const Json& value) {
  switch (value.kind()) {
    case Json::Kind::Null: return false;
    case Json::Kind::Bool: return value.as_bool();
    case Json::Kind::Int: return value.as_int() != 0;
    case Json::Kind::Real: {
      const double number = value.as_real();
      return number != 0.0 && !std::isnan(number);
    }
    case Json::Kind::String: return !value.as_string().empty();
    case Json::Kind::Array:
    case Json::Kind::Object: return true;
  }
  return false;
}
[[nodiscard]] std::string js_number_text(double number) {
  if (std::isnan(number)) return "NaN";
  if (std::isinf(number)) return number > 0 ? "Infinity" : "-Infinity";
  if (number == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof buffer, number);
  return result.ec == std::errc{} ? std::string(buffer, result.ptr) : std::string("NaN");
}
[[nodiscard]] std::string js_value_text(const Json* value);
[[nodiscard]] std::string js_array_text(const Json& value) {
  std::string out;
  const auto& items = value.as_array();
  for (std::size_t index = 0; index < items.size(); ++index) {
    if (index > 0) out += ',';
    if (!items[index].is_null()) out += js_value_text(&items[index]);
  }
  return out;
}
[[nodiscard]] std::string js_value_text(const Json* value) {
  if (value == nullptr) return "undefined";
  switch (value->kind()) {
    case Json::Kind::Null: return "null";
    case Json::Kind::Bool: return value->as_bool() ? "true" : "false";
    case Json::Kind::Int: return std::to_string(value->as_int());
    case Json::Kind::Real: return js_number_text(value->as_real());
    case Json::Kind::String: return value->as_string();
    case Json::Kind::Array: return js_array_text(*value);
    case Json::Kind::Object: return "[object Object]";
  }
  return "undefined";
}
[[nodiscard]] std::size_t utf16_length(std::string_view value) {
  std::size_t units = 0;
  std::size_t index = 0;
  while (index < value.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(value, next);
    if (!cp.has_value()) { ++units; ++index; continue; }
    units += *cp > 0xFFFF ? 2 : 1;
    index = next;
  }
  return units;
}
[[nodiscard]] std::string utf16_prefix(std::string_view value, std::size_t target_units) {
  if (target_units == 0) return std::string{};
  std::string out;
  out.reserve(value.size());
  std::size_t used = 0;
  std::size_t index = 0;
  while (index < value.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(value, next);
    if (!cp.has_value()) {
      if (used + 1 > target_units) break;
      out.push_back(value[index]);
      ++used;
      ++index;
      continue;
    }
    const std::size_t units = *cp > 0xFFFF ? 2 : 1;
    if (used + units > target_units) break;
    out.append(value.substr(index, next - index));
    used += units;
    index = next;
  }
  return out;
}
[[nodiscard]] double slice_end_units(double max, double length) {
  if (std::isnan(max)) return 0.0;
  const double integer = std::isinf(max) ? max : std::trunc(max);
  if (integer < 0.0) {
    const double from_end = length + integer;
    return from_end < 0.0 ? 0.0 : from_end;
  }
  return integer > length ? length : integer;
}
[[nodiscard]] std::string resolve_home_path(std::string_view home, std::string_view rest) {
  std::vector<std::string_view> segments;
  const auto add_segments = [&](std::string_view text) {
    std::size_t start = 0;
    while (start <= text.size()) {
      const std::size_t slash = text.find('/', start);
      const std::string_view segment =
          slash == std::string_view::npos ? text.substr(start) : text.substr(start, slash - start);
      if (!segment.empty() && segment != ".") {
        if (segment == "..") {
          if (!segments.empty()) segments.pop_back();
        } else {
          segments.push_back(segment);
        }
      }
      if (slash == std::string_view::npos) break;
      start = slash + 1;
    }
  };
  if (!rest.empty() && rest.front() == '/') add_segments(rest);
  else { add_segments(home); add_segments(rest); }
  std::string out;
  for (const std::string_view segment : segments) { out.push_back('/'); out.append(segment); }
  return out.empty() ? std::string("/") : out;
}
[[nodiscard]] bool equals_ascii_ci(std::string_view text, std::size_t offset,
                                   std::string_view pattern) {
  if (offset + pattern.size() > text.size()) return false;
  for (std::size_t index = 0; index < pattern.size(); ++index) {
    if (ascii_lower(text[offset + index]) != ascii_lower(pattern[index])) return false;
  }
  return true;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> homeDirectory(const cppan::Json& env) { return utils_home_directory(env); }
[[nodiscard]] cppan::Result<std::string> messageOf(const cppan::Json& error) { return js_value_text(&error); }
[[nodiscard]] cppan::Result<std::string> onOff(bool value) { return std::string(value ? "on" : "off"); }
[[nodiscard]] cppan::Result<std::string> formatCount(double value, std::string_view singular,
                                                     const cppan::Json& plural) {
  const std::string noun = value == 1.0 ? std::string(singular) : js_value_text(&plural);
  return js_number_text(value) + " " + noun;
}
[[nodiscard]] cppan::Result<std::string> messageContentText(const cppan::Json& content,
                                                            const cppan::Json& strict) {
  const bool strict_mode = truthy(strict);
  if (content.is_string()) return strict_mode ? std::string{} : content.as_string();
  if (!content.is_array()) return std::string{};
  std::string out;
  bool first = true;
  for (const Json& block : content.as_array()) {
    if (block.is_string()) {
      if (strict_mode) continue;
      if (!first) out.push_back('\n');
      out += block.as_string();
      first = false;
      continue;
    }
    if (!block.is_object()) continue;
    const Json* type = block.find("type");
    const Json* text = block.find("text");
    if (type == nullptr || !type->is_string() || type->as_string() != "text") continue;
    if (text == nullptr || !text->is_string()) continue;
    if (strict_mode && text->as_string().empty()) continue;
    if (!first) out.push_back('\n');
    out += text->as_string();
    first = false;
  }
  return out;
}
[[nodiscard]] cppan::Result<std::string> expandHomePath(std::string_view path, std::string_view home) {
  if (path == "~") return std::string(home);
  if (path.size() >= 2 && path[0] == '~' && (path[1] == '/' || path[1] == '\\')) {
    return resolve_home_path(home, path.substr(2));
  }
  return std::string(path);
}
[[nodiscard]] cppan::Result<std::string> truncateText(std::string_view value, double max) {
  const std::size_t length = utf16_length(value);
  if (static_cast<double>(length) <= max) return std::string(value);
  const double end = slice_end_units(max, static_cast<double>(length));
  return utf16_prefix(value, end <= 0.0 ? 0 : static_cast<std::size_t>(end)) + "…";
}
[[nodiscard]] cppan::Result<std::string> escapeClosingTag(std::string_view text,
                                                          std::string_view tag) {
  std::string pattern;
  pattern.reserve(tag.size() + 3);
  pattern += "</"; pattern += tag; pattern.push_back('>');
  std::string replacement;
  replacement.reserve(tag.size() + 4);
  replacement += "<\\/"; replacement += tag; replacement.push_back('>');
  std::string out;
  out.reserve(text.size());
  std::size_t index = 0;
  while (index < text.size()) {
    if (equals_ascii_ci(text, index, std::string_view(pattern))) {
      out += replacement;
      index += pattern.size();
    } else {
      out.push_back(text[index]);
      ++index;
    }
  }
  return out;
}
[[nodiscard]] cppan::Result<std::string> prefixBytes(std::string_view value, double limit) {
  if (limit <= 0.0 || value.empty()) return std::string{};
  if (static_cast<double>(value.size()) <= limit) return std::string(value);
  std::string out;
  out.reserve(value.size());
  std::size_t used = 0;
  std::size_t index = 0;
  while (index < value.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(value, next);
    if (!cp.has_value()) {
      if (static_cast<double>(used + 1) > limit) break;
      out.push_back(value[index]); ++used; ++index; continue;
    }
    const std::size_t size = next - index;
    if (static_cast<double>(used + size) > limit) break;
    out.append(value.substr(index, size));
    used += size;
    index = next;
  }
  return out;
}
[[nodiscard]] cppan::Result<bool> isProcessAlive(double pid) {
  constexpr double kMaxSafe = 9007199254740991.0;
  if (!std::isfinite(pid) || std::trunc(pid) != pid || std::fabs(pid) > kMaxSafe || pid <= 0.0) {
    return false;
  }
  if (pid > static_cast<double>(INT_MAX)) {
    return cppan::unexpected(cppan::PortError{"RangeError", "process.kill PID out of range"});
  }
  errno = 0;
  if (::kill(static_cast<pid_t>(pid), 0) == 0) return true;
  const int code = errno;
  if (code == ESRCH) return false;
  if (code == EPERM) return true;
  return cppan::unexpected(cppan::PortError{"Error", "process.kill failed"});
}
}  // namespace utils
