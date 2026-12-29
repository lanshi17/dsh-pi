// Port of src.tools.custom-tools (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <algorithm>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <map>
#include <optional>
#include <cmath>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
#include "cppan/custom_tools_support.hpp"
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
  if (value->is_number()) {
    const double number = value->as_number();
    if (std::isfinite(number) && std::trunc(number) == number && std::fabs(number) < 1e21) {
      return std::to_string(static_cast<long long>(number));
    }
    return cppan::dump(*value);
  }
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

namespace {
using cppan::Json;
[[nodiscard]] Json opaque_undefined_json() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] std::string join_abs(std::initializer_list<std::string_view> parts) {
  std::filesystem::path joined;
  for (const std::string_view part : parts) {
    if (part.empty()) continue;
    if (std::filesystem::path(part).is_absolute()) joined = std::filesystem::path(part);
    else joined /= std::filesystem::path(part);
  }
  return joined.lexically_normal().generic_string();
}
[[nodiscard]] std::string tools_dir_of(const std::string& cwd) { return join_abs({cwd, ".dsh-pi", "tools"}); }
[[nodiscard]] std::string user_tools_dir_of(const std::string& home) { return join_abs({home, ".dsh-pi", "tools"}); }
[[nodiscard]] std::string tools_trust_file(const std::string& home) { return join_abs({home, ".dsh-pi", "tools-trust.json"}); }
[[nodiscard]] double limit_or(const Json& limits, const char* key, double fallback) {
  if (!limits.is_object()) return fallback;
  const Json* value = limits.find(key);
  if (value == nullptr || value->is_null()) return fallback;
  if (value->is_number()) return value->as_number();
  if (value->is_object() && value->find("$opaque") != nullptr) return fallback;
  return fallback;
}
[[nodiscard]] Json list_tool_files_impl(const std::string& dir, const Json& limits) {
  const double max_files = limit_or(limits, "maxFiles", 20.0);
  const double max_bytes = limit_or(limits, "maxBytes", 128.0 * 1024.0);
  std::error_code ec;
  if (!std::filesystem::is_directory(dir, ec)) return Json::array();
  std::vector<std::string> entries;
  std::filesystem::directory_iterator it(dir, ec);
  if (ec) return Json::array();
  for (; it != std::filesystem::directory_iterator(); it.increment(ec)) {
    if (ec) break;
    entries.push_back(it->path().filename().string());
  }
  std::sort(entries.begin(), entries.end());
  Json::Array files;
  for (const std::string& entry : entries) {
    if (static_cast<double>(files.size()) >= max_files) break;
    if (!entry.ends_with(".js") && !entry.ends_with(".mjs")) continue;
    const std::string path = join_abs({dir, entry});
    std::error_code sec;
    const auto status = std::filesystem::status(path, sec);
    if (sec || !std::filesystem::is_regular_file(status)) continue;
    const auto size = static_cast<double>(std::filesystem::file_size(path, sec));
    if (sec || size > max_bytes) continue;
    Json::Object item;
    item.emplace_back("path", Json::string(path));
    item.emplace_back("size", Json::real(size));
    files.push_back(Json::object(std::move(item)));
  }
  return Json::array(std::move(files));
}
[[nodiscard]] Json read_trust_json(const std::string& file) {
  Json::Object trust;
  std::ifstream input(file, std::ios::binary);
  if (!input) return Json::object(std::move(trust));
  std::string content((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
  Json parsed;
  try { parsed = cppan::parse(content); } catch (...) { return Json::object(std::move(trust)); }
  const Json* files = parsed.is_object() ? parsed.find("files") : nullptr;
  if (files == nullptr || !files->is_object()) return Json::object(std::move(trust));
  for (const auto& [name, value] : files->as_object()) if (value.is_string()) trust.emplace_back(name, value);
  return Json::object(std::move(trust));
}
void write_trust_json(const std::string& file, const Json& trust) {
  Json::Object payload;
  payload.emplace_back("version", Json::real(1.0));
  payload.emplace_back("files", trust);
  dshfs::write_atomic(file, cppan::dump(Json::object(std::move(payload)), true) + "\n");
}
[[nodiscard]] std::optional<std::string> read_file_text(const std::string& file) {
  std::ifstream input(file, std::ios::binary);
  if (!input) return std::nullopt;
  return std::string((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
}
}  // namespace

[[nodiscard]] cppan::Result<cppan::Json> listToolFiles(std::string_view dir, const cppan::Json& limits) {
  try {
    return list_tool_files_impl(std::string(dir), limits);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<std::map<std::string, std::string>> readToolsTrust(std::string_view home) {
  std::map<std::string, std::string> out;
  const Json trust = read_trust_json(tools_trust_file(std::string(home)));
  if (trust.is_object()) for (const auto& [k, v] : trust.as_object()) if (v.is_string()) out.emplace(k, v.as_string());
  return out;
}

[[nodiscard]] cppan::Result<cppan::Json> trustCustomTools(std::string_view cwd, std::string_view home) {
  try {
    const std::string home_text(home);
    const std::string trust_file = tools_trust_file(home_text);
    Json trust = read_trust_json(trust_file);
    Json::Object trust_map;
    if (trust.is_object()) for (const auto& [k, v] : trust.as_object()) trust_map.emplace_back(k, v);
    Json::Array trusted;
    Json::Array missing;
    for (const std::string& dir : {tools_dir_of(std::string(cwd)), user_tools_dir_of(home_text)}) {
      const Json files = list_tool_files_impl(dir, Json::object());
      if (!files.is_array() || files.as_array().empty()) {
        missing.push_back(Json::string(dir));
        continue;
      }
      for (const Json& file : files.as_array()) {
        const std::string path = file.find("path")->as_string();
        const auto content = read_file_text(path);
        if (!content.has_value()) { missing.push_back(Json::string(path)); continue; }
        const std::string hash = dshfs::sha256_hex(*content);
        bool replaced = false;
        for (auto& entry : trust_map) if (entry.first == path) { entry.second = Json::string(hash); replaced = true; break; }
        if (!replaced) trust_map.emplace_back(path, Json::string(hash));
        trusted.push_back(Json::string(path));
      }
    }
    write_trust_json(trust_file, Json::object(trust_map));
    Json::Object out;
    out.emplace_back("trusted", Json::array(std::move(trusted)));
    out.emplace_back("missing", Json::array(std::move(missing)));
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<cppan::Json> untrustCustomTools(std::string_view home) {
  try {
    write_trust_json(tools_trust_file(std::string(home)), Json::object());
    return opaque_undefined_json();
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<cppan::Json> customToolsStatus(std::string_view cwd, std::string_view home, const cppan::Json& enabledOverride) {
  try {
    const std::string home_text(home);
    const std::string cwd_text(cwd);
    const Json trust = read_trust_json(tools_trust_file(home_text));
    Json::Array files;
    for (const std::string& dir : {tools_dir_of(cwd_text), user_tools_dir_of(home_text)}) {
      const Json listed = list_tool_files_impl(dir, Json::object());
      if (!listed.is_array()) continue;
      for (const Json& file : listed.as_array()) {
        const std::string path = file.find("path")->as_string();
        bool trusted = false;
        const auto content = read_file_text(path);
        if (content.has_value()) {
          const Json* recorded = trust.is_object() ? trust.find(path) : nullptr;
          trusted = recorded != nullptr && recorded->is_string() && recorded->as_string() == dshfs::sha256_hex(*content);
        }
        Json::Object item;
        item.emplace_back("path", Json::string(path));
        item.emplace_back("trusted", Json::boolean(trusted));
        files.push_back(Json::object(std::move(item)));
      }
    }
    Json enabled_value = Json::boolean(false);
    if (enabledOverride.is_bool()) enabled_value = enabledOverride;
    Json::Object out;
    out.emplace_back("enabled", enabled_value);
    out.emplace_back("projectDir", Json::string(tools_dir_of(cwd_text)));
    out.emplace_back("userDir", Json::string(user_tools_dir_of(home_text)));
    out.emplace_back("files", Json::array(std::move(files)));
    out.emplace_back("registered", Json::array());
    out.emplace_back("errors", Json::array());
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

}  // namespace custom_tools
