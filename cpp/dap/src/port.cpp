// Port of src.tools.dap.dap (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include <sys/stat.h>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module dap;
namespace dap {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] cppan::PortError dap_error(std::string m) { return cppan::PortError{"DapError", std::move(m)}; }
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
[[nodiscard]] std::string coalesce(const Json* value, const char* fallback) {
  if (value == nullptr || value->is_null()) return fallback;
  return js_value_string(value);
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
[[nodiscard]] std::string config_path(std::string_view home) {
  std::string combined(home);
  if (!combined.empty()) combined.push_back('/');
  combined += ".dsh-pi/dap.json";
  return normalize_posix(combined);
}
[[nodiscard]] std::string home_directory() {
  const char* home = std::getenv("HOME");
  if (home != nullptr) {
    const std::string trimmed = trim_ws(home);
    if (!trimmed.empty()) return trimmed;
  }
  const char* profile = std::getenv("USERPROFILE");
  if (profile != nullptr) {
    const std::string trimmed = trim_ws(profile);
    if (!trimmed.empty()) return trimmed;
  }
  return "/";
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
[[nodiscard]] Json invalid_result(const std::string& message) {
  Json::Object config;
  config.emplace_back("adapters", Json::object());
  Json::Object out;
  out.emplace_back("config", Json::object(std::move(config)));
  out.emplace_back("errors", Json::array({Json::string(message)}));
  return Json::object(std::move(out));
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> dapConfigPath(std::string_view home) { return config_path(home); }
[[nodiscard]] cppan::Result<cppan::Json> parseDapConfig(std::string_view text) {
  Json parsed;
  std::string parse_message;
  if (!parse_json_js(text, parsed, parse_message)) return invalid_result("dap.json is not valid JSON: " + parse_message);
  const bool is_record = parsed.is_object() || parsed.is_array();
  const Json* raw = is_record && parsed.is_object() ? parsed.find("adapters") : nullptr;
  if (raw == nullptr || raw->is_null() || (!raw->is_object() && !raw->is_array())) {
    return invalid_result("dap.json needs an \"adapters\" object");
  }
  Json::Object adapters;
  Json::Array errors;
  const auto process = [&](const std::string& name, const Json& value) {
    if (value.is_null() || (!value.is_object() && !value.is_array())) {
      errors.push_back(Json::string("adapters." + name + " must be an object"));
      return;
    }
    const Json* command = get(value, "command");
    if (command == nullptr || !command->is_string() || trim_ws(command->as_string()).empty()) {
      errors.push_back(Json::string("adapters." + name + " needs a non-empty \"command\""));
      return;
    }
    const Json* args = get(value, "args");
    if (args != nullptr) {
      bool valid = args->is_array();
      if (valid) for (const Json& arg : args->as_array()) if (!arg.is_string()) { valid = false; break; }
      if (!valid) {
        errors.push_back(Json::string("adapters." + name + " \"args\" must be an array of strings"));
        return;
      }
    }
    const Json* type = get(value, "type");
    if (type != nullptr) {
      if (!type->is_string() || trim_ws(type->as_string()).empty()) {
        errors.push_back(Json::string("adapters." + name + " \"type\" must be a non-empty string"));
        return;
      }
    }
    const Json* request = get(value, "request");
    if (request != nullptr) {
      if (!request->is_string() || (request->as_string() != "launch" && request->as_string() != "attach")) {
        errors.push_back(Json::string("adapters." + name + " \"request\" must be \"launch\" or \"attach\""));
        return;
      }
    }
    Json::Object entry;
    entry.emplace_back("command", Json::string(trim_ws(command->as_string())));
    if (args != nullptr) entry.emplace_back("args", *args);
    if (type != nullptr) entry.emplace_back("type", *type);
    if (request != nullptr) entry.emplace_back("request", *request);
    adapters.emplace_back(name, Json::object(std::move(entry)));
  };
  if (raw->is_object()) {
    for (const auto& [name, value] : raw->as_object()) process(name, value);
  } else {
    const Json::Array& items = raw->as_array();
    for (std::size_t i = 0; i < items.size(); ++i) process(std::to_string(i), items[i]);
  }
  Json::Object config;
  config.emplace_back("adapters", Json::object(std::move(adapters)));
  const Json* fallback = is_record && parsed.is_object() ? parsed.find("default") : nullptr;
  if (fallback != nullptr && fallback->is_string() && !trim_ws(fallback->as_string()).empty()) {
    config.emplace_back("default", Json::string(trim_ws(fallback->as_string())));
  }
  Json::Object out;
  out.emplace_back("config", Json::object(std::move(config)));
  out.emplace_back("errors", Json::array(std::move(errors)));
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> resolveAdapter(const cppan::Json& config, const cppan::Json& requested, std::string_view home) {
  std::string name;
  bool has_name = false;
  if (requested.is_string()) {
    const std::string trimmed = trim_ws(requested.as_string());
    if (!trimmed.empty()) { name = trimmed; has_name = true; }
  } else if (!requested.is_null() && !requested.is_bool() && !requested.is_number()) {
    return cppan::unexpected(type_error("requested?.trim is not a function"));
  } else if (requested.is_bool() || requested.is_number()) {
    return cppan::unexpected(type_error("requested?.trim is not a function"));
  }
  if (config.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'default')"));
  }
  if (!has_name) {
    const Json* fallback = get(config, "default");
    bool fallback_used = false;
    if (fallback != nullptr) {
      if (fallback->is_string()) {
        if (!fallback->as_string().empty()) { name = fallback->as_string(); has_name = true; fallback_used = true; }
      } else if (fallback->is_bool()) {
        if (fallback->as_bool()) { name = "true"; has_name = true; fallback_used = true; }
      } else if (fallback->is_number() && fallback->as_number() != 0.0) {
        name = js_number(fallback->as_number()); has_name = true; fallback_used = true;
      }
    }
    if (!fallback_used) {
      const Json* adapters = get(config, "adapters");
      if (adapters != nullptr && adapters->is_object() && !adapters->as_object().empty()) {
        name = adapters->as_object().front().first;
        has_name = true;
      }
    }
  }
  const std::string path = config_path(std::string(home));
  if (!has_name || name.empty()) {
    return cppan::unexpected(dap_error("No debug adapter is configured. Add one to " + path + "."));
  }
  const Json* adapters = get(config, "adapters");
  const Json* adapter = adapters != nullptr && adapters->is_object() ? adapters->find(name) : nullptr;
  if (adapter == nullptr) {
    return cppan::unexpected(dap_error("Unknown debug adapter \"" + name + "\". Configure it in " + path + "."));
  }
  Json::Object out;
  out.emplace_back("name", Json::string(name));
  out.emplace_back("adapter", *adapter);
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<std::string> formatThreads(const cppan::Json& body) {
  if (body.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'threads')"));
  const Json* threads = get(body, "threads");
  if (threads == nullptr || !threads->is_array() || threads->as_array().empty()) return std::string("No threads.");
  std::string out;
  bool first = true;
  for (const Json& thread : threads->as_array()) {
    if (!first) out.push_back('\n');
    first = false;
    out += "#" + coalesce(get(thread, "id"), "?") + " " + coalesce(get(thread, "name"), "thread");
  }
  return out;
}
[[nodiscard]] cppan::Result<std::string> formatStack(const cppan::Json& body) {
  if (body.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'stackFrames')"));
  const Json* frames = get(body, "stackFrames");
  if (frames == nullptr || !frames->is_array() || frames->as_array().empty()) return std::string("No stack frames.");
  std::string out;
  bool first = true;
  for (const Json& frame : frames->as_array()) {
    if (!first) out.push_back('\n');
    first = false;
    const Json* source = get(frame, "source");
    if (source != nullptr && source->is_null()) source = nullptr;
    const Json* source_path = source != nullptr ? get(*source, "path") : nullptr;
    const std::string path = source_path != nullptr && source_path->is_string()
      ? source_path->as_string() : coalesce(get(frame, "name"), "?");
    out += "#" + coalesce(get(frame, "id"), "?") + " " + coalesce(get(frame, "name"), "?") + " at " + path + ":" +
      coalesce(get(frame, "line"), "?") + ":" + coalesce(get(frame, "column"), "?");
  }
  return out;
}
[[nodiscard]] cppan::Result<std::string> formatVariables(std::string_view scopeName, const cppan::Json& body) {
  if (body.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'variables')"));
  const Json* variables = get(body, "variables");
  if (variables == nullptr || !variables->is_array() || variables->as_array().empty()) {
    return std::string(scopeName) + "\n  (none)";
  }
  std::vector<std::string> lines;
  for (const Json& variable : variables->as_array()) {
    const Json* type = get(variable, "type");
    const std::string type_text = type != nullptr && type->is_string() ? ": " + type->as_string() : "";
    lines.push_back("  " + coalesce(get(variable, "name"), "?") + " = " + coalesce(get(variable, "value"), "?") + type_text);
  }
  std::string out(scopeName);
  out.push_back('\n');
  for (std::size_t i = 0; i < lines.size(); ++i) {
    if (i != 0) out.push_back('\n');
    out += lines[i];
  }
  return out;
}
[[nodiscard]] cppan::Result<std::string> formatEvaluate(const cppan::Json& body) {
  if (body.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'result')"));
  const Json* result = get(body, "result");
  if (result == nullptr) return std::string("No result.");
  const Json* type = get(body, "type");
  const std::string type_text = type != nullptr && type->is_string() ? " (" + type->as_string() + ")" : "";
  return js_value_string(result) + type_text;
}
[[nodiscard]] cppan::Result<std::string> formatBreakpoints(const cppan::Json& body) {
  if (body.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'breakpoints')"));
  const Json* breakpoints = get(body, "breakpoints");
  if (breakpoints == nullptr || !breakpoints->is_array() || breakpoints->as_array().empty()) {
    return std::string("No breakpoints.");
  }
  std::string out;
  bool first = true;
  for (const Json& breakpoint : breakpoints->as_array()) {
    if (!first) out.push_back('\n');
    first = false;
    const Json* verified = get(breakpoint, "verified");
    const std::string state = verified != nullptr && verified->is_bool() && verified->as_bool() ? "verified" : "unverified";
    const Json* message = get(breakpoint, "message");
    const std::string note = message != nullptr && message->is_string() ? " · " + message->as_string() : "";
    out += "line " + coalesce(get(breakpoint, "line"), "?") + " " + state + note;
  }
  return out;
}
[[nodiscard]] cppan::Result<std::string> formatStop(const cppan::Json& body) {
  const bool record = body.is_object() || body.is_array();
  const Json* reason = record ? get(body, "reason") : nullptr;
  const Json* thread = record ? get(body, "threadId") : nullptr;
  const std::string reason_text = reason != nullptr && reason->is_string() ? reason->as_string() : "stopped";
  std::string out = "stopped (" + reason_text + ")";
  if (thread != nullptr && thread->is_number()) out += " · thread " + js_number(thread->as_number());
  return out;
}

[[nodiscard]] cppan::Result<cppan::Json> readDapConfig(std::string_view home) {
  const std::string path = dapConfigPath(home).value();
  std::error_code ec;
  const auto empty = [] {
    Json::Object out;
    out.emplace_back("adapters", Json::object());
    return Json::object(std::move(out));
  };
  if (!std::filesystem::exists(path, ec)) return empty();
  std::ifstream input(path, std::ios::binary);
  if (!input) return empty();
  std::ostringstream buffer;
  buffer << input.rdbuf();
  const auto parsed = parseDapConfig(buffer.str());
  if (!parsed.has_value()) return empty();
  const Json* config = parsed->is_object() ? parsed->find("config") : nullptr;
  if (config == nullptr || !config->is_object()) return empty();
  return *config;
}

[[nodiscard]] std::string_view dapConfigPathFast(std::string_view home) {
  if (home.empty()) return ".dsh-pi/dap.json";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = dapConfigPath(home);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] const cppan::Json* parseDapConfigFast(std::string_view text) {
  if (text.empty()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = parseDapConfig("");
      return built.has_value() ? *built : cppan::Json::object();
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = parseDapConfig(text);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* readDapConfigFast(std::string_view home) {
  static thread_local cppan::Json storage;
  static thread_local std::string cached_home;
  static thread_local bool cached = false;
  static thread_local bool cached_exists = false;
  static thread_local long long cached_sec = 0;
  static thread_local long long cached_nsec = 0;
  static thread_local long long cached_size = 0;
  const std::string path = dapConfigPath(home).value();
  struct stat info {};
  const bool stat_ok = ::stat(path.c_str(), &info) == 0 && S_ISREG(info.st_mode);
  if (cached && cached_home == home && cached_exists == stat_ok &&
      (!stat_ok || (info.st_mtim.tv_sec == cached_sec && info.st_mtim.tv_nsec == cached_nsec &&
                    info.st_size == cached_size))) {
    return &storage;
  }
  const cppan::Result<cppan::Json> built = readDapConfig(home);
  if (!built.has_value()) throw built.error();
  storage = *built;
  cached_home = home;
  cached = true;
  cached_exists = stat_ok;
  if (stat_ok) {
    cached_sec = info.st_mtim.tv_sec;
    cached_nsec = info.st_mtim.tv_nsec;
    cached_size = info.st_size;
  }
  return &storage;
}
[[nodiscard]] const cppan::Json* resolveAdapterFast(const cppan::Json& config, const cppan::Json& requested,
                                                    std::string_view home) {
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = resolveAdapter(config, requested, home);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] std::string_view formatThreadsFast(const cppan::Json& body) {
  if (body.is_object()) {
    const cppan::Json* threads = get(body, "threads");
    if (threads == nullptr || !threads->is_array() || threads->as_array().empty()) return "No threads.";
  }
  static thread_local std::string storage;
  const cppan::Result<std::string> built = formatThreads(body);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] std::string_view formatStackFast(const cppan::Json& body) {
  if (body.is_object()) {
    const cppan::Json* frames = get(body, "stackFrames");
    if (frames == nullptr || !frames->is_array() || frames->as_array().empty()) return "No stack frames.";
  }
  static thread_local std::string storage;
  const cppan::Result<std::string> built = formatStack(body);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] std::string_view formatVariablesFast(std::string_view scopeName, const cppan::Json& body) {
  if (body.is_object()) {
    const cppan::Json* variables = get(body, "variables");
    if (variables == nullptr || !variables->is_array() || variables->as_array().empty()) {
      static thread_local std::string storage;
      storage.clear();
      storage.append(scopeName).append("\n  (none)");
      return storage;
    }
  }
  static thread_local std::string storage;
  const cppan::Result<std::string> built = formatVariables(scopeName, body);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] std::string_view formatEvaluateFast(const cppan::Json& body) {
  if (body.is_object() && get(body, "result") == nullptr) return "No result.";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = formatEvaluate(body);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] std::string_view formatBreakpointsFast(const cppan::Json& body) {
  if (body.is_object()) {
    const cppan::Json* breakpoints = get(body, "breakpoints");
    if (breakpoints == nullptr || !breakpoints->is_array() || breakpoints->as_array().empty()) {
      return "No breakpoints.";
    }
  }
  static thread_local std::string storage;
  const cppan::Result<std::string> built = formatBreakpoints(body);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] std::string_view formatStopFast(const cppan::Json& body) {
  if (!body.is_object() && !body.is_array()) return "stopped (stopped)";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = formatStop(body);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
}  // namespace dap
