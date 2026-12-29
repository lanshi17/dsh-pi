// Port of src.terminal.chat.settings.permissions (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module permissions;
namespace permissions {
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
[[nodiscard]] bool has_content(std::string_view text) { return !trim_ws(text).empty(); }
[[nodiscard]] char ascii_lower(char value) {
  return value >= 'A' && value <= 'Z' ? static_cast<char>(value - 'A' + 'a') : value;
}
[[nodiscard]] std::string lower_ascii(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  for (const char ch : text) out.push_back(ascii_lower(ch));
  return out;
}
[[nodiscard]] bool contains_whitespace(std::string_view text) {
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { ++index; continue; }
    if (is_ws(*cp)) return true;
    index = next;
  }
  return false;
}
[[nodiscard]] Json undefined_marker() {
  Json::Object object;
  object.emplace_back("$opaque", Json::string("undefined"));
  return Json::object(std::move(object));
}
[[nodiscard]] std::vector<std::string> preset_names(const Json& service) {
  std::vector<std::string> values;
  if (!service.is_object()) return values;
  const Json* names = service.find("names");
  if (names == nullptr || !names->is_array()) return values;
  for (const Json& entry : names->as_array()) {
    if (!entry.is_string() || !has_content(entry.as_string())) continue;
    const std::string& name = entry.as_string();
    bool seen = false;
    for (const std::string& existing : values) if (existing == name) { seen = true; break; }
    if (!seen) values.push_back(name);
  }
  return values;
}
[[nodiscard]] Json choice(const std::string& value, std::string_view description) {
  Json::Object object;
  object.emplace_back("value", Json::string(value));
  object.emplace_back("label", Json::string(value));
  object.emplace_back("description", Json::string(std::string(description)));
  return Json::object(std::move(object));
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> permissionPresetChoices(const cppan::Json& service) {
  Json::Array choices;
  for (const std::string& value : preset_names(service)) {
    choices.push_back(choice(value, "permission preset"));
  }
  return Json::array(std::move(choices));
}
[[nodiscard]] cppan::Result<cppan::Json> nextPermissionPreset(const cppan::Json& service,
                                                             const cppan::Json& current) {
  const std::vector<std::string> values = preset_names(service);
  if (values.empty()) return undefined_marker();
  std::optional<std::string> active;
  if (current.is_string()) active = current.as_string();
  std::ptrdiff_t index = -1;
  if (active.has_value()) {
    for (std::size_t position = 0; position < values.size(); ++position) {
      if (values[position] == *active) { index = static_cast<std::ptrdiff_t>(position); break; }
    }
  }
  const std::size_t next = static_cast<std::size_t>((index + 1 + static_cast<std::ptrdiff_t>(values.size())) %
                                                    static_cast<std::ptrdiff_t>(values.size()));
  return Json::string(values[next]);
}
[[nodiscard]] cppan::Result<cppan::Json> currentPermissionPreset(const cppan::Json& service,
                                                                 const cppan::Json& session) {
  (void)session;
  if (service.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'current')"));
  }
  return undefined_marker();
}
[[nodiscard]] cppan::Result<cppan::Json> permissionPresetCompletions(const cppan::Json& service,
                                                                    const cppan::Json& current,
                                                                    std::string_view argumentPrefix) {
  const std::string needle = lower_ascii(trim_ws(argumentPrefix));
  if (contains_whitespace(needle)) return Json::array();
  std::optional<std::string> active;
  if (current.is_string()) active = current.as_string();
  Json::Array result;
  for (const std::string& value : preset_names(service)) {
    if (!lower_ascii(value).starts_with(needle)) continue;
    result.push_back(choice(value, active.has_value() && value == *active
                                        ? "current · permission preset" : "permission preset"));
  }
  return Json::array(std::move(result));
}
}  // namespace permissions
