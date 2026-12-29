// Port of src.terminal.chat.commands.update (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module update;
namespace update {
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
  index += length;
  return cp;
}
[[nodiscard]] std::string_view trim_js(std::string_view text) {
  std::size_t begin = 0;
  while (begin < text.size()) {
    std::size_t next = begin;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    begin = next;
  }
  std::size_t end = text.size();
  while (end > begin) {
    std::size_t start = end - 1;
    while (start > begin && (static_cast<unsigned char>(text[start]) & 0xC0) == 0x80) --start;
    std::size_t next = start;
    const auto cp = decode_utf8(text, next);
    if (cp.has_value() && next == end && is_ws(*cp)) end = start;
    else break;
  }
  return text.substr(begin, end - begin);
}
[[nodiscard]] Json js_numbers(Json value) {
  if (value.is_integer()) return Json::real(static_cast<double>(value.as_int()));
  if (value.is_array()) {
    Json::Array items;
    for (const Json& item : value.as_array()) items.push_back(js_numbers(item));
    return Json::array(std::move(items));
  }
  if (value.is_object()) {
    Json::Object fields;
    for (const auto& [name, item] : value.as_object()) fields.emplace_back(name, js_numbers(item));
    return Json::object(std::move(fields));
  }
  return value;
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> updateCheckEnv(const cppan::Json& env) {
  if (env.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'DSH_PI_HOST_HOME')"));
  }
  if (!env.is_object()) return js_numbers(env);
  const Json* host_field = env.find("DSH_PI_HOST_HOME");
  if (host_field == nullptr || host_field->is_null() || !host_field->is_string()) return js_numbers(env);
  const std::string host(trim_js(host_field->as_string()));
  if (host.empty()) return js_numbers(env);
  Json::Object fields;
  for (const auto& [name, value] : env.as_object()) {
    if (name == "HOME" || name == "USERPROFILE") fields.emplace_back(name, Json::string(host));
    else fields.emplace_back(name, js_numbers(value));
  }
  bool has_home = false, has_profile = false;
  for (const auto& [name, value] : fields) {
    (void)value;
    if (name == "HOME") has_home = true;
    if (name == "USERPROFILE") has_profile = true;
  }
  if (!has_home) fields.emplace_back("HOME", Json::string(host));
  if (!has_profile) fields.emplace_back("USERPROFILE", Json::string(host));
  return Json::object(std::move(fields));
}
[[nodiscard]] UpdateRequestFast parseUpdateRequestFast(std::string_view raw_input) {
  const std::string_view argument = trim_js(raw_input);
  if (argument.empty()) return UpdateRequestFast{"update", {}};
  if (argument == "--check" || argument == "check") return UpdateRequestFast{"check", {}};
  return UpdateRequestFast{"error", "Usage: /update [--check]"};
}
[[nodiscard]] cppan::Result<cppan::Json> parseUpdateRequest(std::string_view rawInput) {
  const UpdateRequestFast result = parseUpdateRequestFast(rawInput);
  if (const std::string_view kind(result.kind); kind == "error") {
    return Json::object({{"kind", Json::string("error")},
                         {"text", Json::string(std::string(result.text))}});
  } else {
    return Json::object({{"kind", Json::string(std::string(kind))}});
  }
}
}  // namespace update
