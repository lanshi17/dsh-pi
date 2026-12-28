// Port of src.security.hooks (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <limits>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module hooks;
namespace hooks {
namespace {
using cppan::Json;
bool hooks_enabled = false;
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
[[nodiscard]] std::size_t utf16_length(std::string_view text) {
  std::size_t units = 0;
  std::size_t index = 0;
  while (index < text.size()) {
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { ++units; ++index; continue; }
    units += *cp > 0xFFFF ? 2 : 1;
  }
  return units;
}
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value > 0 ? "Infinity" : "-Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (result.ec == std::errc()) return std::string(buffer, result.ptr);
  return "NaN";
}
[[nodiscard]] std::string js_value_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_string()) return value->as_string();
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_integer()) return std::to_string(value->as_int());
  if (value->is_number()) return js_number(value->as_number());
  return "[object Object]";
}
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0 && !std::isnan(value->as_number());
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
[[nodiscard]] std::string pad_end(std::string text, std::size_t width) {
  const std::size_t length = utf16_length(text);
  if (length < width) text.append(width - length, ' ');
  return text;
}
[[nodiscard]] std::string normalize_posix(std::string_view path) {
  const bool absolute = !path.empty() && path.front() == '/';
  std::vector<std::string> segments;
  for (std::size_t start = 0; start <= path.size();) {
    const std::size_t slash = path.find('/', start);
    const std::string seg = slash == std::string_view::npos
      ? std::string(path.substr(start))
      : std::string(path.substr(start, slash - start));
    if (seg == "..") {
      if (!segments.empty() && segments.back() != "..") segments.pop_back();
      else if (!absolute) segments.push_back("..");
    } else if (!seg.empty() && seg != ".") {
      segments.push_back(seg);
    }
    if (slash == std::string_view::npos) break;
    start = slash + 1;
  }
  if (absolute) {
    std::string out = "/";
    for (std::size_t i = 0; i < segments.size(); ++i) {
      if (i != 0) out.push_back('/');
      out += segments[i];
    }
    return out;
  }
  if (segments.empty()) return ".";
  std::string out;
  for (std::size_t i = 0; i < segments.size(); ++i) {
    if (i != 0) out.push_back('/');
    out += segments[i];
  }
  return out;
}
[[nodiscard]] std::string join_home_file(std::string_view home, const char* name) {
  std::string combined(home);
  if (!combined.empty()) combined.push_back('/');
  combined += ".dsh-pi/";
  combined += name;
  return normalize_posix(combined);
}
[[nodiscard]] bool parse_json_js(std::string_view text, Json& out, std::string& error_message) {
  try {
    out = cppan::parse(text);
    return true;
  } catch (const cppan::JsonError& error) {
    error_message = trim_ws(text).empty() ? "Unexpected end of JSON input" : error.what();
    return false;
  } catch (...) {
    error_message = "Unexpected end of JSON input";
    return false;
  }
}
[[nodiscard]] std::optional<Json> parse_entry(const Json& value, const std::string& label, Json::Array& errors) {
  const std::size_t error_count = errors.size();
  if (value.is_null() || (!value.is_object() && !value.is_array())) {
    errors.push_back(Json::string(label + " must be an object"));
    return std::nullopt;
  }
  const Json* command = get(value, "command");
  if (command == nullptr || !command->is_string() || trim_ws(command->as_string()).empty()) {
    errors.push_back(Json::string(label + " needs a non-empty \"command\""));
    return std::nullopt;
  }
  std::optional<Json> match;
  const Json* raw_match = get(value, "match");
  if (raw_match != nullptr) {
    if (raw_match->is_string()) {
      const std::string trimmed = trim_ws(raw_match->as_string());
      if (!trimmed.empty()) {
        Json::Array items;
        items.push_back(Json::string(trimmed));
        match = Json::array(std::move(items));
      } else {
        errors.push_back(Json::string(label + " \"match\" must be a tool name or an array of names"));
      }
    } else if (raw_match->is_array()) {
      Json::Array items;
      for (const Json& item : raw_match->as_array()) {
        if (!item.is_string()) continue;
        const std::string trimmed = trim_ws(item.as_string());
        if (!trimmed.empty()) items.push_back(Json::string(trimmed));
      }
      if (items.empty()) {
        errors.push_back(Json::string(label + " \"match\" is empty; omit it to match every tool"));
      } else {
        match = Json::array(std::move(items));
      }
    } else {
      errors.push_back(Json::string(label + " \"match\" must be a tool name or an array of names"));
    }
  }
  double timeout_ms = 10000.0;
  const Json* raw_timeout = get(value, "timeoutMs");
  if (raw_timeout != nullptr) {
    if (!raw_timeout->is_number() || !std::isfinite(raw_timeout->as_number()) || raw_timeout->as_number() <= 0.0) {
      errors.push_back(Json::string(label + " \"timeoutMs\" must be a positive number"));
    } else {
      timeout_ms = std::min(60000.0, std::max(100.0, std::floor(raw_timeout->as_number() + 0.5)));
    }
  }
  if (errors.size() > error_count) return std::nullopt;
  Json::Object entry;
  entry.emplace_back("command", Json::string(trim_ws(command->as_string())));
  if (match.has_value()) entry.emplace_back("match", *match);
  entry.emplace_back("timeoutMs", Json::real(timeout_ms));
  return Json::object(std::move(entry));
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> hooksFilePath(std::string_view cwd) {
  return join_home_file(cwd, "hooks.json");
}
[[nodiscard]] cppan::Result<std::string> userHooksFilePath(std::string_view home) {
  return join_home_file(home, "hooks.json");
}
[[nodiscard]] cppan::Result<std::string> trustFilePath(std::string_view home) {
  return join_home_file(home, "hooks-trust.json");
}
[[nodiscard]] cppan::Result<cppan::Json> parseHooksJson(std::string_view text) {
  Json parsed;
  std::string error_message;
  if (!parse_json_js(text, parsed, error_message)) {
    Json::Object hooks_object;
    Json::Object out;
    out.emplace_back("hooks", Json::object(std::move(hooks_object)));
    out.emplace_back("errors", Json::array({Json::string("hooks.json is not valid JSON: " + error_message)}));
    return Json::object(std::move(out));
  }
  const bool has_record = parsed.is_object() || parsed.is_array();
  const Json* raw = has_record && parsed.is_object() ? parsed.find("hooks") : nullptr;
  if (raw == nullptr || raw->is_null() || (!raw->is_object() && !raw->is_array())) {
    Json::Object hooks_object;
    Json::Object out;
    out.emplace_back("hooks", Json::object(std::move(hooks_object)));
    out.emplace_back("errors", Json::array({Json::string("hooks.json needs a \"hooks\" object")}));
    return Json::object(std::move(out));
  }
  Json::Object hooks;
  Json::Array errors;
  static constexpr const char* event_names[] = {"session-start", "pre-tool", "post-tool", "turn-end"};
  for (const char* event : event_names) {
    const Json* value = raw->is_object() ? raw->find(event) : nullptr;
    if (value == nullptr) continue;
    if (!value->is_array()) {
      errors.push_back(Json::string(std::string("\"") + event + "\" must be an array of hook entries"));
      continue;
    }
    Json::Array entries;
    const Json::Array& items = value->as_array();
    for (std::size_t index = 0; index < items.size(); ++index) {
      const std::string label = std::string(event) + "[" + std::to_string(index) + "]";
      const auto entry = parse_entry(items[index], label, errors);
      if (entry.has_value()) entries.push_back(*entry);
    }
    if (!entries.empty()) hooks.emplace_back(event, Json::array(std::move(entries)));
  }
  Json::Object out;
  out.emplace_back("hooks", Json::object(std::move(hooks)));
  out.emplace_back("errors", Json::array(std::move(errors)));
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<bool> isFileTrusted(const cppan::Json& state, const cppan::Json& trust) {
  if (state.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'exists')"));
  }
  if (!truthy(get(state, "exists"))) return false;
  const Json* sha = get(state, "sha256");
  if (sha == nullptr) return false;
  if (!sha->is_string()) return false;
  const std::string key = js_value_string(get(state, "path"));
  if (trust.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading '" + key + "')"));
  }
  if (!trust.is_object()) return false;
  const Json* value = trust.find(key);
  if (value == nullptr || !value->is_string()) return false;
  return value->as_string() == sha->as_string();
}
[[nodiscard]] cppan::Result<std::string> hooksStatusText(const cppan::Json& status) {
  if (status.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'enabled')"));
  }
  const auto describe = [](const char* label, const Json& state, bool trusted) -> std::string {
    if (state.is_null()) return std::string();
    const Json* path = get(state, "path");
    if (!truthy(get(state, "exists"))) {
      return pad_end(label, 8) + " " + js_value_string(path) + " · missing";
    }
    double count = 0.0;
    const Json* hooks = get(state, "hooks");
    if (hooks != nullptr && hooks->is_object()) {
      for (const auto& [name, entries] : hooks->as_object()) {
        (void)name;
        if (entries.is_array()) count += static_cast<double>(entries.as_array().size());
        else if (entries.is_string()) count += static_cast<double>(utf16_length(entries.as_string()));
      }
    }
    const Json* raw_errors = get(state, "errors");
    std::size_t error_count = 0;
    std::string first_error;
    if (raw_errors != nullptr && raw_errors->is_array()) {
      error_count = raw_errors->as_array().size();
      if (error_count > 0) {
        const Json& first = raw_errors->as_array()[0];
        if (!first.is_null()) first_error = js_value_string(&first);
      }
    }
    const std::string errors_part = error_count == 0
      ? ""
      : " · " + std::to_string(error_count) + " problem(s): " + first_error;
    return pad_end(label, 8) + " " + js_value_string(path) + " · " + (trusted ? "trusted" : "untrusted") +
      " · " + js_number(count) + " hook(s)" + errors_part;
  };
  const bool enabled = truthy(get(status, "enabled"));
  const Json* project = get(status, "project");
  const Json* user = get(status, "user");
  if (project == nullptr || project->is_null() || user == nullptr || user->is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'exists')"));
  }
  const std::string out =
    std::string("Hooks: ") + (enabled ? "enabled" : "disabled (set hooks: true in the profile patch)") + "\n" +
    describe("project", *project, truthy(get(status, "projectTrusted"))) + "\n" +
    describe("user", *user, truthy(get(status, "userTrusted"))) + "\n" +
    "\n"
    "Trust binds to the file contents: /hooks trust records the current hashes,\n"
    "and editing a hooks file requires trusting it again. pre-tool hooks deny a\n"
    "tool call by exiting 2; stdout/stderr becomes the denial reason.\n"
    "Payload: JSON on stdin (event, sessionId, cwd, tool?, result?, turn?).\n"
    "Env: DSH_HOOK_EVENT, DSH_HOOK_SESSION, DSH_HOOK_CWD, DSH_HOOK_TOOL.";
  return out;
}
[[nodiscard]] cppan::Result<cppan::Json> setHooksEnabled(bool enabled) {
  hooks_enabled = enabled;
  return Json::object({{"$opaque", Json::string("undefined")}});
}
[[nodiscard]] cppan::Result<bool> isHooksEnabled() { return hooks_enabled; }
}  // namespace hooks
