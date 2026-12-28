// Port of src.terminal.chat.providers.model-options (ts) as a C++20 module implementation unit; targets C++23.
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
module model_options;
namespace model_options {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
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
[[nodiscard]] std::string js_value_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_string()) return value->as_string();
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_integer()) return std::to_string(value->as_int());
  if (value->is_number()) return std::to_string(value->as_number());
  return "[object Object]";
}
[[nodiscard]] std::vector<std::string> split_whitespace(std::string_view argument) {
  if (argument.empty()) return std::vector<std::string>{std::string()};
  std::vector<std::string> parts;
  std::size_t start = 0;
  std::size_t index = 0;
  while (index < argument.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(argument, next);
    if (!cp.has_value()) { ++index; continue; }
    if (!is_ws(*cp)) { index = next; continue; }
    parts.emplace_back(argument.substr(start, index - start));
    while (index < argument.size()) {
      std::size_t probe = index;
      const auto current = decode_utf8(argument, probe);
      if (!current.has_value()) { ++index; continue; }
      if (!is_ws(*current)) break;
      index = probe;
    }
    start = index;
  }
  parts.emplace_back(argument.substr(start));
  return parts;
}
[[nodiscard]] std::string target_label(const Json& choice) {
  if (choice.is_null()) return "undefined/undefined";
  return js_value_string(get(choice, "provider")) + "/" + js_value_string(get(choice, "model"));
}
[[nodiscard]] bool field_equals(const Json& choice, const char* key, const std::string& expected) {
  if (choice.is_null()) return false;
  const Json* field = get(choice, key);
  return field != nullptr && field->is_string() && field->as_string() == expected;
}
[[nodiscard]] cppan::Result<Json> match_choice_impl(const Json& choices, std::string_view argument, std::string_view command) {
  const std::vector<std::string> parts = split_whitespace(argument);
  if (parts.size() > 2) return Json::string("Usage: /" + std::string(command) + " [provider/]model");
  if (choices.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'filter')"));
  if (!choices.is_array()) return cppan::unexpected(type_error("choices.filter is not a function"));
  if (choices.as_array().empty()) {
    return Json::string("Unknown model: " + std::string(argument) + ". Run /model to list available models.");
  }
  std::vector<const Json*> matches;
  if (parts.size() == 2) {
    for (const Json& choice : choices.as_array()) {
      if (choice.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'provider')"));
      if (field_equals(choice, "provider", parts[0]) && field_equals(choice, "model", parts[1])) matches.push_back(&choice);
    }
  } else {
    for (const Json& choice : choices.as_array()) {
      if (choice.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'provider')"));
      if (target_label(choice) == argument) matches.push_back(&choice);
    }
    if (matches.empty()) {
      for (const Json& choice : choices.as_array()) {
        if (field_equals(choice, "model", std::string(argument))) matches.push_back(&choice);
      }
    }
  }
  if (matches.size() > 1) {
    return Json::string("Model \"" + std::string(argument) + "\" is advertised by multiple providers; use /" +
                        std::string(command) + " <provider>/<model>.");
  }
  if (matches.empty()) {
    return Json::string("Unknown model: " + std::string(argument) + ". Run /model to list available models.");
  }
  return *matches[0];
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> matchModelChoice(const cppan::Json& choices, std::string_view argument,
                                                          std::string_view command) {
  return match_choice_impl(choices, argument, command);
}
}  // namespace model_options
