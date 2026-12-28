// Port of src.capability (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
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
module index;
namespace index {
namespace {
using cppan::Json;
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (result.ec != std::errc()) return "NaN";
  return std::string(buffer, result.ptr);
}
[[nodiscard]] std::string js_string(const Json& value) {
  if (value.is_null()) return "null";
  if (value.is_bool()) return value.as_bool() ? "true" : "false";
  if (value.is_string()) return value.as_string();
  if (value.is_number()) return js_number(value.as_number());
  if (value.is_array()) {
    std::string out;
    for (std::size_t i = 0; i < value.as_array().size(); ++i) {
      if (i != 0) out.push_back(',');
      const Json& item = value.as_array()[i];
      if (item.is_null()) continue;
      out += js_string(item);
    }
    return out;
  }
  return "[object Object]";
}
[[nodiscard]] double string_to_number(const std::string& raw) {
  std::size_t start = 0, end = raw.size();
  while (start < end && (raw[start] == ' ' || raw[start] == '\t' || raw[start] == '\n' || raw[start] == '\r')) ++start;
  while (end > start && (raw[end - 1] == ' ' || raw[end - 1] == '\t' || raw[end - 1] == '\n' || raw[end - 1] == '\r')) --end;
  const std::string trimmed = raw.substr(start, end - start);
  if (trimmed.empty()) return 0.0;
  char* finish = nullptr;
  const double parsed = std::strtod(trimmed.c_str(), &finish);
  if (finish != nullptr && *finish == '\0') return parsed;
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] double to_number(const Json& value) {
  if (value.is_null()) return 0.0;
  if (value.is_bool()) return value.as_bool() ? 1.0 : 0.0;
  if (value.is_number()) return value.as_number();
  if (value.is_string()) return string_to_number(value.as_string());
  if (value.is_array()) return string_to_number(js_string(value));
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] double priority_of(const Json& provider) {
  if (!provider.is_object()) return std::numeric_limits<double>::quiet_NaN();
  const Json* priority = provider.find("priority");
  if (priority == nullptr) return std::numeric_limits<double>::quiet_NaN();
  return to_number(*priority);
}
[[nodiscard]] std::optional<char32_t> next_cp(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3
                          : (first & 0xF8) == 0xF0 ? 4 : 0;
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
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> loadCapability(const cppan::Json& capability, const cppan::Json& providers,
                                                        const cppan::Json& ctx) {
  (void)capability;
  (void)ctx;
  std::vector<Json> elems;
  if (providers.is_array()) {
    elems = providers.as_array();
  } else if (providers.is_string()) {
    const std::string& text = providers.as_string();
    std::size_t index = 0;
    while (index < text.size()) {
      const std::size_t begin = index;
      const auto cp = next_cp(text, index);
      if (!cp.has_value()) break;
      elems.emplace_back(Json::string(text.substr(begin, index - begin)));
    }
  } else {
    return cppan::unexpected(cppan::PortError{"TypeError", "providers is not iterable"});
  }
  if (elems.size() > 1) {
    for (const Json& elem : elems) {
      if (elem.is_null()) {
        return cppan::unexpected(cppan::PortError{
            "TypeError", "Cannot read properties of null (reading 'priority')"});
      }
    }
    std::stable_sort(elems.begin(), elems.end(), [](const Json& left, const Json& right) {
      const double l = priority_of(left);
      const double r = priority_of(right);
      const double result = r - l;
      if (std::isnan(result) || result == 0.0) return false;
      return result < 0.0;
    });
  }
  Json::Array warnings;
  for (const Json& provider : elems) {
    if (provider.is_null()) {
      return cppan::unexpected(cppan::PortError{
          "TypeError", "Cannot read properties of null (reading 'id')"});
    }
    const Json* id = provider.is_object() ? provider.find("id") : nullptr;
    const std::string id_text = id == nullptr ? "undefined" : js_string(*id);
    warnings.emplace_back(Json::string(id_text + ": provider.load is not a function"));
  }
  Json::Object out;
  out.emplace_back("items", Json::array());
  out.emplace_back("all", Json::array());
  out.emplace_back("warnings", Json::array(std::move(warnings)));
  out.emplace_back("providers", Json::array());
  return Json::object(std::move(out));
}
}  // namespace index
