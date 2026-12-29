// Port of src.tools.devlex.devlex (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include <sys/stat.h>
#include <unistd.h>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module devlex;
namespace devlex {
namespace {
using cppan::Json;
[[nodiscard]] bool is_ws_cp(std::uint32_t cp) {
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
[[nodiscard]] std::string trim_js(std::string_view text) {
  std::size_t start = 0, end = text.size();
  while (start < end) {
    std::size_t probe = start;
    const auto cp = decode_utf8(text, probe);
    if (!cp.has_value() || !is_ws_cp(*cp)) break;
    start = probe;
  }
  while (end > start) {
    std::size_t begin = end - 1;
    while (begin > start && (static_cast<unsigned char>(text[begin]) & 0xC0) == 0x80) --begin;
    std::size_t probe = begin;
    const auto cp = decode_utf8(text, probe);
    if (!cp.has_value() || probe != end || !is_ws_cp(*cp)) break;
    end = begin;
  }
  return std::string(text.substr(start, end - start));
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
struct EntryResult {
  std::optional<Json> server;
  std::vector<std::string> errors;
};
[[nodiscard]] EntryResult parse_server_entry(const Json& value, const std::string& label) {
  EntryResult result;
  if (!value.is_object()) {
    result.errors.push_back(label + " must be an object");
    return result;
  }
  const Json* command = value.find("command");
  if (command == nullptr || !command->is_string() || trim_js(command->as_string()).empty()) {
    result.errors.push_back(label + " needs a non-empty \"command\"");
  }
  const Json* args = value.find("args");
  if (args != nullptr) {
    bool valid = args->is_array();
    if (valid) {
      for (const Json& item : args->as_array()) if (!item.is_string()) { valid = false; break; }
    }
    if (!valid) result.errors.push_back(label + " \"args\" must be an array of strings");
  }
  const Json* env = value.find("env");
  if (env != nullptr) {
    bool valid = env->is_object();
    if (valid) {
      for (const auto& [name, item] : env->as_object()) {
        (void)name;
        if (!item.is_string()) { valid = false; break; }
      }
    }
    if (!valid) result.errors.push_back(label + " \"env\" must be an object of string values");
  }
  const Json* cwd = value.find("cwd");
  if (cwd != nullptr && (!cwd->is_string() || trim_js(cwd->as_string()).empty())) {
    result.errors.push_back(label + " \"cwd\" must be a non-empty string");
  }
  const Json* timeout = value.find("timeoutMs");
  if (timeout != nullptr) {
    bool valid = timeout->is_number();
    if (valid) {
      const double number = timeout->as_number();
      valid = std::isfinite(number) && std::trunc(number) == number && number >= 100.0 && number <= 600000.0;
    }
    if (!valid) result.errors.push_back(label + " \"timeoutMs\" must be an integer between 100 and 600000");
  }
  if (!result.errors.empty() || command == nullptr || !command->is_string()) return result;
  Json::Object server;
  server.emplace_back("command", Json::string(trim_js(command->as_string())));
  if (args != nullptr) server.emplace_back("args", *args);
  if (env != nullptr) server.emplace_back("env", *env);
  if (cwd != nullptr) server.emplace_back("cwd", *cwd);
  if (timeout != nullptr) server.emplace_back("timeoutMs", Json::real(timeout->as_number()));
  result.server = Json::object(std::move(server));
  return result;
}
[[nodiscard]] Json result_json(std::optional<Json> server, std::vector<std::string> errors) {
  Json::Object config;
  if (server.has_value()) config.emplace_back("server", std::move(*server));
  Json::Array messages;
  for (std::string& error : errors) messages.push_back(Json::string(std::move(error)));
  Json::Object out;
  out.emplace_back("config", Json::object(std::move(config)));
  out.emplace_back("errors", Json::array(std::move(messages)));
  return Json::object(std::move(out));
}
[[nodiscard]] Json error_result(std::string message) {
  return result_json(std::nullopt, std::vector<std::string>{std::move(message)});
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> devlexConfigPath(std::string_view home) {
  std::string combined(home);
  if (!combined.empty()) combined.push_back('/');
  combined += ".dsh-pi/devlex.json";
  return normalize_posix(combined);
}
[[nodiscard]] cppan::Result<cppan::Json> parseDevlexConfig(std::string_view text) {
  Json parsed;
  try {
    parsed = cppan::parse(text);
  } catch (const cppan::JsonError& error) {
    const std::string message = trim_js(text).empty() ? "Unexpected end of JSON input" : error.what();
    return error_result("devlex.json is not valid JSON: " + message);
  } catch (...) {
    return error_result("devlex.json is not valid JSON: Unexpected end of JSON input");
  }
  if (!parsed.is_object()) return error_result("devlex.json must be a JSON object");
  const Json* servers = parsed.find("mcpServers");
  if (servers != nullptr) {
    if (!servers->is_object()) return error_result("devlex.json \"mcpServers\" must be an object");
    const Json* entry = servers->find("devlex");
    if (entry == nullptr) return error_result("devlex.json needs \"mcpServers.devlex\"");
    EntryResult result = parse_server_entry(*entry, "mcpServers.devlex");
    return result_json(std::move(result.server), std::move(result.errors));
  }
  EntryResult result = parse_server_entry(parsed, "devlex.json");
  return result_json(std::move(result.server), std::move(result.errors));
}

[[nodiscard]] cppan::Result<cppan::Json> readDevlexConfig(std::string_view home, const cppan::Json& env) {
  const std::string path = devlexConfigPath(home).value();
  std::error_code ec;
  if (std::filesystem::exists(path, ec)) {
    std::ifstream input(path, std::ios::binary);
    if (!input) return Json::object({{"errors", Json::array({Json::string("could not read " + path + ": unknown error")})}});
    std::ostringstream buffer;
    buffer << input.rdbuf();
    const auto parsed = parseDevlexConfig(buffer.str());
    if (!parsed.has_value() || !parsed->is_object()) return Json::object();
    const Json* config = parsed->find("config");
    const Json* errors = parsed->find("errors");
    if (config == nullptr || !config->is_object()) return Json::object();
    const bool has_errors = errors != nullptr && errors->is_array() && !errors->as_array().empty();
    if (!has_errors) return *config;
    Json::Object out;
    for (const auto& [k, v] : config->as_object()) out.emplace_back(k, v);
    out.emplace_back("errors", *errors);
    return Json::object(std::move(out));
  }
  std::optional<std::string> root;
  if (env.is_object()) {
    const Json* value = env.find("DEVLEX_ROOT");
    if (value != nullptr && value->is_string()) root = trim_js(value->as_string());
  }
  if (!root.has_value() || root->empty()) return Json::object();
  const std::string base = *root;
  std::string joined_base = base;
  while (joined_base.size() > 1 && joined_base.back() == '/') joined_base.pop_back();
  if (joined_base.empty()) joined_base = "/";
  const std::string python = normalize_posix(joined_base + "/.venv/bin/python");
  Json::Object server;
  server.emplace_back("command", Json::string(python));
  server.emplace_back("args", Json::array({Json::string("-m"), Json::string("devlex_ml.mcp_server"), Json::string("--db"), Json::string(normalize_posix(joined_base + "/artifacts/devlex.sqlite"))}));
  server.emplace_back("env", Json::object({{"PYTHONPATH", Json::string(normalize_posix(joined_base + "/python"))}}));
  server.emplace_back("cwd", Json::string(base));
  Json::Object out;
  out.emplace_back("server", Json::object(std::move(server)));
  return Json::object(std::move(out));
}

[[nodiscard]] std::string_view devlexConfigPathFast(std::string_view home) {
  if (home.empty()) return ".dsh-pi/devlex.json";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = devlexConfigPath(home);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] const cppan::Json* parseDevlexConfigFast(std::string_view text) {
  if (text.empty()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = parseDevlexConfig("");
      return built.has_value() ? *built : cppan::Json::object();
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = parseDevlexConfig(text);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* readDevlexConfigFast(std::string_view home, const cppan::Json& env) {
  static thread_local cppan::Json storage;
  static thread_local std::string cached_home;
  static thread_local bool cached = false;
  static thread_local long long cached_sec = 0;
  static thread_local long long cached_nsec = 0;
  static thread_local long long cached_size = 0;
  const std::string path = devlexConfigPath(home).value();
  char cwd[4096];
  std::string stat_path = path;
  if (path.starts_with("/proc/self/cwd/") && ::getcwd(cwd, sizeof(cwd)) != nullptr) {
    stat_path = std::string(cwd) + std::string(path.substr(14));
  }
  struct stat info {};
  const bool stat_ok = ::stat(stat_path.c_str(), &info) == 0 && S_ISREG(info.st_mode);
  if (stat_ok && cached && cached_home == home && info.st_mtim.tv_sec == cached_sec &&
      info.st_mtim.tv_nsec == cached_nsec && info.st_size == cached_size) {
    return &storage;
  }
  const cppan::Result<cppan::Json> built = readDevlexConfig(home, env);
  if (!built.has_value()) throw built.error();
  storage = *built;
  if (stat_ok) {
    cached_home = home;
    cached = true;
    cached_sec = info.st_mtim.tv_sec;
    cached_nsec = info.st_mtim.tv_nsec;
    cached_size = info.st_size;
  }
  return &storage;
}
}  // namespace devlex
