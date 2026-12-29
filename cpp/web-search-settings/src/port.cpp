// Port of src.terminal.chat.settings.web-search-settings (ts) as a C++20 module implementation unit; targets C++23.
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
module web_search_settings;
namespace web_search_settings {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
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
[[nodiscard]] const Json* field(const Json& value, const char* key) {
  return value.is_object() ? value.find(key) : nullptr;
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
[[nodiscard]] std::size_t utf16_len(std::string_view text) {
  std::size_t units = 0, index = 0;
  while (index < text.size()) {
    const auto cp = next_cp(text, index);
    if (!cp.has_value()) break;
    units += *cp >= 0x10000 ? 2 : 1;
  }
  return units;
}
[[nodiscard]] std::string length_text(const Json& value) {
  if (value.is_string()) return std::to_string(utf16_len(value.as_string()));
  if (value.is_array()) return std::to_string(value.as_array().size());
  if (value.is_object()) {
    const Json* length = value.find("length");
    return js_string(length);
  }
  return "undefined";
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> formatWebSearchSummary(const cppan::Json& values, bool zh) {
  if (values.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'searchProvider')"));
  const Json* provider = field(values, "searchProvider");
  const Json* web_search = field(values, "webSearch");
  const bool provider_truthy = js_truthy(provider);
  if (!js_truthy(web_search) && !provider_truthy) return zh ? "已关闭公开回退" : "fallback off";
  const std::string provider_text = provider_truthy ? js_string(provider) : (zh ? "自动" : "auto");
  const Json* engines = field(values, "webSearchEngines");
  if (engines == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'length')"));
  if (engines->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  return provider_text + " · " + length_text(*engines) + (zh ? " 引擎" : " engines");
}
}  // namespace web_search_settings
