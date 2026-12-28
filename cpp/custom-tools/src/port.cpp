// Port of src.tools.custom-tools (ts) as a C++20 module implementation unit; targets C++23.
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
module custom_tools;
namespace custom_tools {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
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
[[nodiscard]] bool is_ws(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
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
  std::size_t cursor = start;
  std::size_t end = start;
  while (cursor < text.size()) {
    std::size_t next = cursor;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { end = text.size(); break; }
    if (!is_ws(*cp)) end = next;
    cursor = next;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::string js_value_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_string()) return value->as_string();
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_integer()) return std::to_string(value->as_int());
  if (value->is_number()) return std::to_string(value->as_number());
  if (value->is_array()) {
    std::string out;
    bool first = true;
    for (const Json& item : value->as_array()) {
      if (!first) out.push_back(',');
      first = false;
      if (item.is_null()) continue;
      out += js_value_string(&item);
    }
    return out;
  }
  return "[object Object]";
}
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0;
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] bool valid_tool_name(std::string_view name) {
  if (name.empty() || name.size() > 64) return false;
  for (const char ch : name) {
    if (!((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '_' || ch == '-')) {
      return false;
    }
  }
  return true;
}
[[nodiscard]] std::string join_registered(const Json* registered) {
  if (registered == nullptr || !registered->is_array()) return "none";
  const Json::Array& items = registered->as_array();
  if (items.empty()) return "none";
  std::string out;
  for (std::size_t i = 0; i < items.size(); ++i) {
    if (i != 0) out += ", ";
    const Json& item = items[i];
    if (item.is_null()) continue;
    out += js_value_string(&item);
  }
  return out;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> parseToolModule(const cppan::Json& value) {
  std::vector<const Json*> items;
  if (value.is_array()) {
    for (const Json& item : value.as_array()) items.push_back(&item);
  } else {
    items.push_back(&value);
  }
  Json::Array errors;
  for (std::size_t index = 0; index < items.size(); ++index) {
    const Json& item = *items[index];
    const std::string label = "tool[" + std::to_string(index) + "]";
    if (item.is_null() || (!item.is_object() && !item.is_array())) {
      errors.push_back(Json::string(label + " must be an object"));
      continue;
    }
    const Json* name = get(item, "name");
    if (name == nullptr || !name->is_string() || !valid_tool_name(name->as_string())) {
      errors.push_back(Json::string(label + " needs a name of 1-64 letters, digits, \"_\" or \"-\""));
      continue;
    }
    const Json* description = get(item, "description");
    if (description == nullptr || !description->is_string() || trim_ws(description->as_string()).empty()) {
      errors.push_back(Json::string(label + " (" + name->as_string() + ") needs a non-empty description"));
      continue;
    }
    const Json* parameters = get(item, "parameters");
    if (parameters == nullptr || !parameters->is_object()) {
      errors.push_back(Json::string(label + " (" + name->as_string() + ") needs a JSON Schema \"parameters\" object"));
      continue;
    }
    errors.push_back(Json::string(label + " (" + name->as_string() + ") needs \"output.schema\" and \"output.render\""));
  }
  Json::Object out;
  out.emplace_back("tools", Json::array());
  out.emplace_back("errors", Json::array(std::move(errors)));
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<bool> customToolsEnabled() { return false; }
[[nodiscard]] cppan::Result<std::string> customToolsStatusText(const cppan::Json& status) {
  if (status.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'files')"));
  }
  const Json* files_field = get(status, "files");
  if (files_field == nullptr) {
    return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'length')"));
  }
  if (files_field->is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  }
  if (!files_field->is_array()) return cppan::unexpected(type_error("status.files.map is not a function"));
  std::string files;
  if (files_field->as_array().empty()) {
    files = "  none";
  } else {
    bool first = true;
    for (const Json& file : files_field->as_array()) {
      if (!first) files.push_back('\n');
      first = false;
      files += "  ";
      files += truthy(get(file, "trusted")) ? "trusted  " : "untrusted";
      files.push_back(' ');
      files += js_value_string(get(file, "path"));
    }
  }
  const Json* registered_field = get(status, "registered");
  const Json* errors_field = get(status, "errors");
  std::string out = std::string("Custom tools: ") +
    (truthy(get(status, "enabled")) ? "enabled" : "disabled (set customTools: true in the profile patch)") + "\n" +
    "project dir  " + js_value_string(get(status, "projectDir")) + "\n" +
    "user dir     " + js_value_string(get(status, "userDir")) + "\n" +
    "files\n" + files + "\n" +
    "registered   " + join_registered(registered_field);
  if (errors_field != nullptr && errors_field->is_array() && !errors_field->as_array().empty()) {
    out += "\nerrors";
    for (const Json& error : errors_field->as_array()) {
      out += "\n  " + js_value_string(&error);
    }
  }
  out +=
    "\n\n"
    "Trust binds to the file contents: /tools trust records the current hashes,\n"
    "and editing a module requires trusting it again. Each module default-exports\n"
    "one tool object or an array: { name, description, parameters, output: { schema, render }, execute }.";
  return out;
}
}  // namespace custom_tools
