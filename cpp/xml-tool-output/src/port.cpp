// Port of src.terminal.components.transcript.xml-tool-output (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module xml_tool_output;
namespace xml_tool_output {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] std::optional<char32_t> next_cp(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) { ++index; return static_cast<char32_t>(first); }
  char32_t cp = length == 1 ? static_cast<char32_t>(first) : static_cast<char32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t off = 0; off < length; ++off) {
    const unsigned char next = static_cast<unsigned char>(text[index + off]);
    if (off > 0 && (next & 0xC0) != 0x80) { ++index; return static_cast<char32_t>(first); }
    if (off > 0) cp = (cp << 6) | static_cast<char32_t>(next & 0x3F);
  }
  index += length;
  return cp;
}
[[nodiscard]] std::size_t utf16_len(std::string_view text) {
  std::size_t units = 0, index = 0;
  while (index < text.size()) {
    const auto cp = next_cp(text, index);
    if (!cp.has_value()) break;
    units += *cp >= 0x10000 ? 2 : 1;
  }
  return units;
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_string()) return value->as_string();
  if (value->is_number()) {
    char buffer[64];
    const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value->as_number());
    return result.ec == std::errc() ? std::string(buffer, result.ptr) : "NaN";
  }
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
[[nodiscard]] double to_number_value(const Json* value) {
  if (value == nullptr) return std::numeric_limits<double>::quiet_NaN();
  if (value->is_null()) return 0.0;
  if (value->is_bool()) return value->as_bool() ? 1.0 : 0.0;
  if (value->is_number()) return value->as_number();
  if (value->is_string()) {
    const std::string& text = value->as_string();
    std::size_t start = 0, end = text.size();
    auto ws = [](char ch) { return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\v' || ch == '\f'; };
    while (start < end && ws(text[start])) ++start;
    while (end > start && ws(text[end - 1])) --end;
    const std::string trimmed = text.substr(start, end - start);
    if (trimmed.empty()) return 0.0;
    char* finish = nullptr;
    const double parsed = std::strtod(trimmed.c_str(), &finish);
    if (finish != nullptr && *finish == '\0') return parsed;
    return std::numeric_limits<double>::quiet_NaN();
  }
  if (value->is_array()) {
    const std::string joined = js_string(value);
    if (joined.empty()) return 0.0;
    char* finish = nullptr;
    const double parsed = std::strtod(joined.c_str(), &finish);
    if (finish != nullptr && *finish == '\0') return parsed;
  }
  return std::numeric_limits<double>::quiet_NaN();
}
}  // namespace
[[nodiscard]] cppan::Result<std::vector<std::string>> preview(const cppan::Json& lines, double limit, const cppan::Json& omitted) {
  (void)omitted;
  try {
    if (lines.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
    const Json* length_value = nullptr;
    double length_number = std::numeric_limits<double>::quiet_NaN();
    if (lines.is_array()) {
      length_number = static_cast<double>(lines.as_array().size());
    } else if (lines.is_string()) {
      length_number = static_cast<double>(utf16_len(lines.as_string()));
    } else if (lines.is_object()) {
      length_value = lines.find("length");
      length_number = to_number_value(length_value);
    }
    if (length_number <= limit) {
      std::vector<std::string> out;
      if (lines.is_array()) {
        for (const Json& item : lines.as_array()) out.push_back(item.is_string() ? item.as_string() : js_string(&item));
      } else if (lines.is_string()) {
        const std::string& text = lines.as_string();
        std::size_t index = 0;
        while (index < text.size()) {
          const std::size_t begin = index;
          const auto cp = next_cp(text, index);
          if (!cp.has_value()) break;
          out.push_back(text.substr(begin, index - begin));
        }
      } else {
        return cppan::unexpected(type_error("lines is not iterable"));
      }
      return out;
    }
    if (!lines.is_array() && !lines.is_string()) {
      return cppan::unexpected(type_error("lines.slice is not a function or its return value is not iterable"));
    }
    return cppan::unexpected(type_error("omitted is not a function"));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace xml_tool_output
