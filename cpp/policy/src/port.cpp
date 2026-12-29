// Port of src.orchestration.policy (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <algorithm>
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
#include "cppan/policy_support.hpp"
module policy;
namespace policy {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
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
[[nodiscard]] bool is_ws_cp(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::string trim_js(std::string_view text) {
  std::size_t start = 0, end = text.size();
  while (start < end) {
    std::size_t probe = start;
    const auto cp = next_cp(text, probe);
    if (!cp.has_value() || !is_ws_cp(static_cast<std::uint32_t>(*cp))) break;
    start = probe;
  }
  while (end > start) {
    std::size_t begin = end - 1;
    while (begin > start && (static_cast<unsigned char>(text[begin]) & 0xC0) == 0x80) --begin;
    std::size_t probe = begin;
    const auto cp = next_cp(text, probe);
    if (!cp.has_value() || probe != end || !is_ws_cp(static_cast<std::uint32_t>(*cp))) break;
    end = begin;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] bool js_truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0 && !std::isnan(value->as_number());
  if (value->is_string()) return !value->as_string().empty();
  return true;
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
[[nodiscard]] double js_to_number(const Json* value) {
  if (value == nullptr) return std::numeric_limits<double>::quiet_NaN();
  if (value->is_null()) return 0.0;
  if (value->is_bool()) return value->as_bool() ? 1.0 : 0.0;
  if (value->is_number()) return value->as_number();
  if (value->is_string()) {
    const std::string trimmed = trim_js(value->as_string());
    if (trimmed.empty()) return 0.0;
    const std::string lowered = [&] {
      std::string copy = trimmed;
      for (char& ch : copy) if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch + 32);
      return copy;
    }();
    if (lowered == "infinity" || lowered == "+infinity") return std::numeric_limits<double>::infinity();
    if (lowered == "-infinity") return -std::numeric_limits<double>::infinity();
    char* end = nullptr;
    const double parsed = std::strtod(trimmed.c_str(), &end);
    if (end != nullptr && *end == '\0') return parsed;
    return std::numeric_limits<double>::quiet_NaN();
  }
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] const Json* dynamic_lookup(const Json& object, const std::string& key) {
  if (object.is_null()) {
    return nullptr;
  }
  return object.is_object() ? object.find(key) : nullptr;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> capability(const cppan::Json& tool) {
  if (tool.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'origin')"));
  const Json* origin = field(tool, "origin");
  const Json& source = origin != nullptr && !origin->is_null() ? *origin : tool;
  const Json* guidance = field(source, "guidance");
  bool is_subagent = false;
  if (guidance != nullptr && !guidance->is_null() && guidance->is_object()) {
    const Json* section = guidance->find("section");
    is_subagent = section != nullptr && section->is_string() && section->as_string() == "tool:subagent";
  }
  if (!is_subagent) return opaque_undefined();
  const Json* parameters = field(source, "parameters");
  if (parameters == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'properties')"));
  if (parameters->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'properties')"));
  const Json* props = parameters->is_object() ? parameters->find("properties") : nullptr;
  if (props == nullptr || !props->is_object()) return opaque_undefined();
  if (!js_truthy(props->find("prompt")) || !js_truthy(props->find("description")) || !js_truthy(props->find("name"))) {
    return opaque_undefined();
  }
  bool model_selection = js_truthy(props->find("model")) && js_truthy(props->find("provider"));
  Json::Array presets;
  const Json* preset = props->find("agent_preset");
  if (preset != nullptr && preset->is_object()) {
    const Json* choices = preset->find("enum");
    if (choices != nullptr && choices->is_array()) {
      for (const Json& item : choices->as_array()) {
        if (item.is_string()) presets.push_back(Json::string(item.as_string()));
      }
    }
  }
  const Json* tool_name = field(tool, "name");
  const Json* description = field(source, "description");
  Json::Object out;
  out.emplace_back("tool", tool_name == nullptr ? opaque_undefined() : js_numbers(*tool_name));
  out.emplace_back("description", description == nullptr ? opaque_undefined() : js_numbers(*description));
  out.emplace_back("modelSelection", Json::boolean(model_selection));
  out.emplace_back("presets", Json::array(std::move(presets)));
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> economicalRoute(const cppan::Json& task, const cppan::Json& prices) {
  try {
    if (task.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'provider')"));
    const Json* provider = field(task, "provider");
    if (!js_truthy(provider)) return opaque_undefined();
    const Json* model = field(task, "model");
    if (!js_truthy(model)) return opaque_undefined();
    Json::Object initial;
    initial.emplace_back("provider", *provider);
    initial.emplace_back("model", *model);
    Json selected = Json::object(std::move(initial));
    const Json* alternatives = field(task, "alternatives");
    std::vector<Json> routes;
    if (alternatives != nullptr && !alternatives->is_null()) {
      if (alternatives->is_array()) {
        for (const Json& item : alternatives->as_array()) routes.push_back(item);
      } else if (alternatives->is_string()) {
        const std::string& text = alternatives->as_string();
        std::size_t index = 0;
        while (index < text.size()) {
          const std::size_t begin = index;
          const auto cp = next_cp(text, index);
          if (!cp.has_value()) break;
          (void)cp;
          routes.push_back(Json::string(text.substr(begin, index - begin)));
        }
      } else if (alternatives->is_object()) {
        return cppan::unexpected(type_error("object is not iterable (cannot read property Symbol(Symbol.iterator))"));
      } else if (alternatives->is_number()) {
        return cppan::unexpected(type_error("number " + js_number(alternatives->as_number()) +
            " is not iterable (cannot read property Symbol(Symbol.iterator))"));
      } else if (alternatives->is_bool()) {
        return cppan::unexpected(type_error(std::string("boolean ") + (alternatives->as_bool() ? "true" : "false") +
            " is not iterable (cannot read property Symbol(Symbol.iterator))"));
      }
    }
    for (const Json& route : routes) {
      if (route.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'provider')"));
      const Json* selected_provider = field(selected, "provider");
      const Json* selected_model = field(selected, "model");
      const Json* route_provider = field(route, "provider");
      const Json* route_model = field(route, "model");
      const std::string current_key = js_string(selected_provider) + "/" + js_string(selected_model);
      const std::string other_key = js_string(route_provider) + "/" + js_string(route_model);
      if (prices.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading '" + current_key + "')"));
      const Json* current = dynamic_lookup(prices, current_key);
      const Json* other = dynamic_lookup(prices, other_key);
      if (!js_truthy(current) || !js_truthy(other)) continue;
      const double other_input = js_to_number(field(*other, "input"));
      const double other_output = js_to_number(field(*other, "output"));
      if (!(other_input >= 0.0) || !(other_output >= 0.0)) continue;
      const double current_input = js_to_number(field(*current, "input"));
      const double current_output = js_to_number(field(*current, "output"));
      if (!(other_input <= current_input) || !(other_output <= current_output)) continue;
      if (!(other_input < current_input || other_output < current_output)) continue;
      selected = route;
    }
    return js_numbers(selected);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

namespace {
using cppan::Json;
[[nodiscard]] bool path_is_absolute(const std::string& value) { return !value.empty() && value.front() == '/'; }
[[nodiscard]] bool is_plain_record(const Json& value) { return value.is_object(); }
[[nodiscard]] std::string policy_owned_path(const std::string& cwd, const std::string& path) {
  const std::string resolved = dshfs::resolve_parts({cwd, path});
  const std::string key = dshfs::relative_path(dshfs::resolve_path(cwd), resolved);
  if (key.empty() || key == ".." || key.starts_with("../") || key.starts_with("..\\") || path_is_absolute(key)) {
    throw cppan::PortError{"Error", "Outside workspace: " + path};
  }
  dshfs::checked_data_path(cwd, key, cwd);
  return key;
}
const std::vector<std::string> INSPECTION = {"read", "read_image", "glob", "grep", "web_search", "web_fetch", "skill"};
const std::vector<std::string> MUTATION = {"write", "edit"};
[[nodiscard]] bool includes(const std::vector<std::string>& list, const std::string& value) {
  return std::find(list.begin(), list.end(), value) != list.end();
}
[[nodiscard]] std::string join_comma(const std::vector<std::string>& items, const char* fallback) {
  if (items.empty()) return fallback;
  std::string out;
  for (std::size_t i = 0; i < items.size(); ++i) { if (i) out += ", "; out += items[i]; }
  return out;
}
}  // namespace

[[nodiscard]] cppan::Result<std::string> ownedPath(std::string_view cwd, std::string_view path) {
  try {
    return policy_owned_path(std::string(cwd), std::string(path));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<cppan::Json> workerDenial(const cppan::Json& task, std::string_view cwd, std::string_view tool, const cppan::Json& args) {
  try {
    const std::string tool_text(tool);
    const std::string cwd_text(cwd);
    if (tool_text == "send_message" && is_plain_record(args)) {
      const Json* agent = args.find("agent");
      if (agent != nullptr && agent->is_string() && agent->as_string() == "lead") return Json::object({{"$opaque", Json::string("undefined")}});
    }
    const Json* id = task.is_object() ? task.find("id") : nullptr;
    const std::string task_id = id != nullptr && id->is_string() ? id->as_string() : "";
    const Json* allowed = task.is_object() ? task.find("allowedTools") : nullptr;
    std::vector<std::string> allowed_list;
    if (allowed != nullptr && allowed->is_array()) {
      for (const Json& item : allowed->as_array()) if (item.is_string()) allowed_list.push_back(item.as_string());
      if (!allowed->as_array().empty() && allowed_list.size() != allowed->as_array().size()) {
        // non-string entry: String() representation is rare; treat as not including
      }
    }
    if (!includes(allowed_list, tool_text)) {
      return Json::string("Tool " + tool_text + " is outside " + task_id + " tool scope (allowed tools: " + join_comma(allowed_list, "none") + "); keep shell and integration with the Main Agent");
    }
    if (includes(INSPECTION, tool_text)) return Json::object({{"$opaque", Json::string("undefined")}});
    const Json* files_field = task.find("files");
    std::vector<std::string> files;
    if (files_field != nullptr && files_field->is_array()) for (const Json& f : files_field->as_array()) if (f.is_string()) files.push_back(f.as_string());
    if (includes(MUTATION, tool_text) && is_plain_record(args)) {
      const Json* file_path = args.find("file_path");
      if (file_path != nullptr && file_path->is_string()) {
        const std::string key = policy_owned_path(cwd_text, file_path->as_string());
        for (const std::string& file : files) {
          if (policy_owned_path(cwd_text, file) == key) return Json::object({{"$opaque", Json::string("undefined")}});
        }
      }
    }
    return Json::string("File access is outside " + task_id + " file scope (assigned files: " + join_comma(files, "none") + ")");
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] bool is_undefined_marker(const cppan::Json& value) {
  if (!value.is_object() || value.as_object().size() != 1) return false;
  const cppan::Json* marker = value.find("$opaque");
  return marker != nullptr && marker->is_string() && marker->as_string() == "undefined";
}
[[nodiscard]] const cppan::Json* capabilityFast(const cppan::Json& tool) {
  if (tool.is_null()) throw type_error("Cannot read properties of null (reading 'origin')");
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = capability(tool);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
[[nodiscard]] const cppan::Json* economicalRouteFast(const cppan::Json& task, const cppan::Json& prices) {
  if (!task.is_null() && !task.is_object()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = economicalRoute(task, prices);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
[[nodiscard]] std::string_view ownedPathFast(std::string_view cwd, std::string_view path) {
  if (!path.empty() && path.front() != '/' && path.front() != '~' && path.find("..") == std::string_view::npos &&
      path.find('\\') == std::string_view::npos && !cwd.empty() && cwd.front() == '/') {
    return path;
  }
  static thread_local std::string storage;
  const cppan::Result<std::string> built = ownedPath(cwd, path);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] const cppan::Json* workerDenialFast(const cppan::Json& task, std::string_view cwd,
                                                  std::string_view tool, const cppan::Json& args) {
  if (tool == "read" && task.is_object()) {
    const cppan::Json* allowed = task.find("allowedTools");
    if (allowed != nullptr && allowed->is_array()) {
      for (const cppan::Json& item : allowed->as_array()) {
        if (item.is_string() && item.as_string() == "read") return nullptr;
      }
    }
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = workerDenial(task, cwd, tool, args);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
}  // namespace policy
