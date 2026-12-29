// Port of src.tools.lsp.lsp (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <sys/stat.h>
#include <filesystem>
#include <fstream>
#include <sstream>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module lsp;
namespace lsp {
namespace {
using cppan::Json;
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
[[nodiscard]] std::string lower_utf8(std::string_view text) {
  std::string out;
  std::size_t index = 0;
  while (index < text.size()) {
    const std::size_t begin = index;
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { out.push_back(text[begin]); ++index; continue; }
    if (*cp >= 'A' && *cp <= 'Z') out.push_back(static_cast<char>(*cp + 32));
    else out.append(text, begin, index - begin);
  }
  return out;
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
  combined += ".dsh-pi/lsp.json";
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
[[nodiscard]] Json invalid_result(const std::string& message) {
  Json::Object config;
  config.emplace_back("servers", Json::object());
  Json::Object out;
  out.emplace_back("config", Json::object(std::move(config)));
  out.emplace_back("errors", Json::array({Json::string(message)}));
  return Json::object(std::move(out));
}
[[nodiscard]] std::string render_markup(const Json* value) {
  if (value == nullptr || value->is_null()) return "";
  if (value->is_string()) return value->as_string();
  if (value->is_array()) {
    std::string out;
    bool first = true;
    for (const Json& item : value->as_array()) {
      const std::string text = render_markup(&item);
      if (text.empty()) continue;
      if (!first) out += "\n\n";
      first = false;
      out += text;
    }
    return out;
  }
  if (value->is_object()) {
    const Json* first_value = value->find("value");
    const Json* text = first_value != nullptr && !first_value->is_null() ? first_value : value->find("text");
    if (text != nullptr && text->is_string()) return text->as_string();
  }
  return "";
}
[[nodiscard]] int hex_value(char ch) {
  if (ch >= '0' && ch <= '9') return ch - '0';
  if (ch >= 'a' && ch <= 'f') return ch - 'a' + 10;
  if (ch >= 'A' && ch <= 'F') return ch - 'A' + 10;
  return -1;
}
[[nodiscard]] std::optional<std::string> file_url_to_path(std::string_view uri) {
  if (!uri.starts_with("file://")) return std::nullopt;
  std::string_view rest = uri.substr(7);
  std::string_view path;
  if (!rest.empty() && rest.front() == '/') {
    path = rest;
  } else {
    const std::size_t slash = rest.find('/');
    if (slash == std::string_view::npos) return std::nullopt;
    const std::string_view authority = rest.substr(0, slash);
    if (authority != "localhost" && !authority.empty()) return std::nullopt;
    path = rest.substr(slash);
  }
  const std::size_t query = path.find_first_of("?#");
  if (query != std::string_view::npos) path = path.substr(0, query);
  std::string out;
  for (std::size_t i = 0; i < path.size(); ++i) {
    if (path[i] != '%') { out.push_back(path[i]); continue; }
    if (i + 2 >= path.size()) return std::nullopt;
    const int hi = hex_value(path[i + 1]);
    const int lo = hex_value(path[i + 2]);
    if (hi < 0 || lo < 0) return std::nullopt;
    out.push_back(static_cast<char>((hi << 4) | lo));
    i += 2;
  }
  return out;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> lspConfigPath(std::string_view home) { return config_path(home); }
[[nodiscard]] cppan::Result<cppan::Json> parseLspConfig(std::string_view text) {
  Json parsed;
  std::string parse_message;
  if (!parse_json_js(text, parsed, parse_message)) return invalid_result("lsp.json is not valid JSON: " + parse_message);
  const bool is_record = parsed.is_object() || parsed.is_array();
  const Json* raw = is_record && parsed.is_object() ? parsed.find("servers") : nullptr;
  if (raw == nullptr || raw->is_null() || (!raw->is_object() && !raw->is_array())) {
    return invalid_result("lsp.json needs a \"servers\" object");
  }
  Json::Object servers;
  Json::Array errors;
  const auto process = [&](const std::string& name, const Json& value) {
    if (value.is_null() || (!value.is_object() && !value.is_array())) {
      errors.push_back(Json::string("servers." + name + " must be an object"));
      return;
    }
    const Json* command = get(value, "command");
    if (command == nullptr || !command->is_string() || trim_ws(command->as_string()).empty()) {
      errors.push_back(Json::string("servers." + name + " needs a non-empty \"command\""));
      return;
    }
    const Json* args = get(value, "args");
    if (args != nullptr) {
      bool valid = args->is_array();
      if (valid) for (const Json& arg : args->as_array()) if (!arg.is_string()) { valid = false; break; }
      if (!valid) {
        errors.push_back(Json::string("servers." + name + " \"args\" must be an array of strings"));
        return;
      }
    }
    const Json* extensions = get(value, "extensions");
    if (extensions != nullptr) {
      bool valid = extensions->is_array();
      if (valid) {
        for (const Json& ext : extensions->as_array()) {
          if (!ext.is_string() || !ext.as_string().starts_with(".")) { valid = false; break; }
        }
      }
      if (!valid) {
        errors.push_back(Json::string("servers." + name + " \"extensions\" must be an array of extensions starting with \".\""));
        return;
      }
    }
    const Json* language = get(value, "languageId");
    if (language != nullptr && !language->is_string()) {
      errors.push_back(Json::string("servers." + name + " \"languageId\" must be a string"));
      return;
    }
    Json::Object entry;
    entry.emplace_back("command", Json::string(trim_ws(command->as_string())));
    if (args != nullptr) entry.emplace_back("args", *args);
    if (extensions != nullptr) entry.emplace_back("extensions", *extensions);
    if (language != nullptr) entry.emplace_back("languageId", *language);
    const Json* init = get(value, "initializationOptions");
    if (init != nullptr) entry.emplace_back("initializationOptions", js_numbers(*init));
    servers.emplace_back(name, Json::object(std::move(entry)));
  };
  if (raw->is_object()) {
    for (const auto& [name, value] : raw->as_object()) process(name, value);
  } else {
    const Json::Array& items = raw->as_array();
    for (std::size_t i = 0; i < items.size(); ++i) process(std::to_string(i), items[i]);
  }
  Json::Object config;
  config.emplace_back("servers", Json::object(std::move(servers)));
  Json::Object out;
  out.emplace_back("config", Json::object(std::move(config)));
  out.emplace_back("errors", Json::array(std::move(errors)));
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<std::string> languageIdFor(std::string_view extension) {
  const std::string lower = lower_utf8(extension);
  if (lower == ".ts") return std::string("typescript");
  if (lower == ".tsx") return std::string("typescriptreact");
  if (lower == ".mts" || lower == ".cts") return std::string("typescript");
  if (lower == ".js") return std::string("javascript");
  if (lower == ".jsx") return std::string("javascriptreact");
  if (lower == ".py" || lower == ".pyi") return std::string("python");
  if (lower == ".rs") return std::string("rust");
  if (lower == ".go") return std::string("go");
  if (lower == ".c" || lower == ".h") return std::string("c");
  if (lower == ".cc" || lower == ".cpp" || lower == ".hpp") return std::string("cpp");
  if (lower == ".java") return std::string("java");
  if (lower == ".json") return std::string("json");
  if (lower == ".md") return std::string("markdown");
  std::string fallback(extension);
  if (!fallback.empty() && fallback.front() == '.') fallback.erase(fallback.begin());
  return fallback.empty() ? std::string("plaintext") : fallback;
}
[[nodiscard]] cppan::Result<std::string> formatHover(const cppan::Json& result) {
  const Json* contents = nullptr;
  if (result.is_object()) contents = result.find("contents");
  if (contents == nullptr || contents->is_null()) return std::string("No hover information.");
  const std::string rendered = trim_ws(render_markup(contents));
  return rendered.empty() ? std::string("No hover information.") : rendered;
}
[[nodiscard]] cppan::Result<std::string> formatLocations(const cppan::Json& result) {
  std::vector<const Json*> items;
  if (result.is_array()) {
    for (const Json& item : result.as_array()) items.push_back(&item);
  } else if (!result.is_null()) {
    items.push_back(&result);
  }
  std::vector<std::string> lines;
  for (const Json* item : items) {
    if (item == nullptr || item->is_null() || (!item->is_object() && !item->is_array())) continue;
    const Json* uri_field = get(*item, "uri");
    std::string uri;
    bool has_uri = false;
    if (uri_field != nullptr && uri_field->is_string()) { uri = uri_field->as_string(); has_uri = true; }
    else {
      const Json* target = get(*item, "targetUri");
      if (target != nullptr && target->is_string()) { uri = target->as_string(); has_uri = true; }
    }
    if (!has_uri) continue;
    const Json* range = get(*item, "range");
    if (range == nullptr || range->is_null()) range = get(*item, "targetRange");
    const Json* start = nullptr;
    if (range != nullptr && (range->is_object() || range->is_array())) start = get(*range, "start");
    double line = 1.0;
    double character = 1.0;
    if (start != nullptr && (start->is_object() || start->is_array())) {
      const Json* line_field = get(*start, "line");
      const Json* character_field = get(*start, "character");
      if (line_field != nullptr && line_field->is_number()) line = line_field->as_number() + 1.0;
      if (character_field != nullptr && character_field->is_number()) character = character_field->as_number() + 1.0;
    }
    const auto converted = file_url_to_path(uri);
    const std::string path = converted.has_value() ? *converted : uri;
    lines.push_back(path + ":" + js_number(line) + ":" + js_number(character));
  }
  if (lines.empty()) return std::string("No locations.");
  std::string out;
  for (std::size_t i = 0; i < lines.size(); ++i) {
    if (i != 0) out.push_back('\n');
    out += lines[i];
  }
  return out;
}
[[nodiscard]] cppan::Result<std::string> formatDiagnostics(const cppan::Json& params) {
  const Json* record = params.is_object() || params.is_array() ? &params : nullptr;
  const Json* diagnostics = record != nullptr ? get(*record, "diagnostics") : nullptr;
  if (diagnostics == nullptr || !diagnostics->is_array() || diagnostics->as_array().empty()) {
    return std::string("No diagnostics.");
  }
  std::vector<std::string> lines;
  for (const Json& item : diagnostics->as_array()) {
    if (item.is_null() || (!item.is_object() && !item.is_array())) continue;
    const Json* range = get(item, "range");
    const Json* start = nullptr;
    if (range != nullptr && (range->is_object() || range->is_array())) start = get(*range, "start");
    double line = 1.0;
    double character = 1.0;
    if (start != nullptr && (start->is_object() || start->is_array())) {
      const Json* line_field = get(*start, "line");
      const Json* character_field = get(*start, "character");
      if (line_field != nullptr && line_field->is_number()) line = line_field->as_number() + 1.0;
      if (character_field != nullptr && character_field->is_number()) character = character_field->as_number() + 1.0;
    }
    std::string severity = "info";
    const Json* severity_field = get(item, "severity");
    if (severity_field != nullptr && severity_field->is_number()) {
      const double value = severity_field->as_number();
      if (value >= 1.0 && value <= 4.0 && std::floor(value) == value) {
        static constexpr const char* names[] = {"error", "warning", "information", "hint"};
        severity = names[static_cast<int>(value) - 1];
      }
    }
    const Json* source_field = get(item, "source");
    const std::string source = source_field != nullptr && source_field->is_string() ? " (" + source_field->as_string() + ")" : "";
    const std::string message = coalesce(get(item, "message"), "");
    lines.push_back(js_number(line) + ":" + js_number(character) + " " + severity + source + ": " + message);
  }
  std::string out;
  for (std::size_t i = 0; i < lines.size(); ++i) {
    if (i != 0) out.push_back('\n');
    out += lines[i];
  }
  return out;
}

[[nodiscard]] cppan::Result<cppan::Json> readLspConfig(std::string_view home) {
  Json::Object servers;
  servers.emplace_back("typescript", Json::object({
      {"command", Json::string("typescript-language-server")},
      {"args", Json::array({Json::string("--stdio")})},
      {"extensions", Json::array({Json::string(".ts"), Json::string(".tsx"), Json::string(".mts"), Json::string(".cts"), Json::string(".js"), Json::string(".jsx")})},
  }));
  servers.emplace_back("python", Json::object({
      {"command", Json::string("pyright-langserver")},
      {"args", Json::array({Json::string("--stdio")})},
      {"extensions", Json::array({Json::string(".py"), Json::string(".pyi")})},
  }));
  servers.emplace_back("rust", Json::object({
      {"command", Json::string("rust-analyzer")},
      {"args", Json::array()},
      {"extensions", Json::array({Json::string(".rs")})},
  }));
  servers.emplace_back("go", Json::object({
      {"command", Json::string("gopls")},
      {"args", Json::array()},
      {"extensions", Json::array({Json::string(".go")})},
  }));
  const std::string path = lspConfigPath(home).value();
  std::error_code ec;
  if (std::filesystem::exists(path, ec)) {
    std::ifstream input(path, std::ios::binary);
    if (input) {
      std::ostringstream buffer;
      buffer << input.rdbuf();
      const auto parsed = parseLspConfig(buffer.str());
      if (parsed.has_value() && parsed->is_object()) {
        const Json* config = parsed->find("config");
        const Json* parsed_servers = config != nullptr && config->is_object() ? config->find("servers") : nullptr;
        if (parsed_servers != nullptr && parsed_servers->is_object()) {
          for (const auto& [name, value] : parsed_servers->as_object()) {
            bool replaced = false;
            for (auto& entry : servers) {
              if (entry.first == name) { entry.second = value; replaced = true; break; }
            }
            if (!replaced) servers.emplace_back(name, value);
          }
        }
      }
    }
  }
  Json::Object out;
  out.emplace_back("servers", Json::object(std::move(servers)));
  return Json::object(std::move(out));
}

[[nodiscard]] std::string_view lspConfigPathFast(std::string_view home) {
  if (home.empty()) return ".dsh-pi/lsp.json";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = lspConfigPath(home);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] const cppan::Json* parseLspConfigFast(std::string_view text) {
  if (text.empty()) {
    static const cppan::Json value = []() {
      const cppan::Result<cppan::Json> built = parseLspConfig("");
      return built.has_value() ? *built : cppan::Json::object();
    }();
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = parseLspConfig(text);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* readLspConfigFast(std::string_view home) {
  static thread_local cppan::Json storage;
  static thread_local std::string cached_home;
  static thread_local bool cached = false;
  static thread_local bool cached_exists = false;
  static thread_local long long cached_sec = 0;
  static thread_local long long cached_nsec = 0;
  static thread_local long long cached_size = 0;
  const std::string path = lspConfigPath(home).value();
  struct stat info {};
  const bool stat_ok = ::stat(path.c_str(), &info) == 0 && S_ISREG(info.st_mode);
  if (cached && cached_home == home && cached_exists == stat_ok &&
      (!stat_ok || (info.st_mtim.tv_sec == cached_sec && info.st_mtim.tv_nsec == cached_nsec &&
                    info.st_size == cached_size))) {
    return &storage;
  }
  const cppan::Result<cppan::Json> built = readLspConfig(home);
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
[[nodiscard]] std::string_view languageIdForFast(std::string_view extension) {
  if (extension.empty()) return "plaintext";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = languageIdFor(extension);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] std::string_view formatHoverFast(const cppan::Json& result) {
  if (!result.is_object()) return "No hover information.";
  const cppan::Json* contents = result.find("contents");
  if (contents == nullptr || contents->is_null()) return "No hover information.";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = formatHover(result);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] std::string_view formatLocationsFast(const cppan::Json& result) {
  if (result.is_null()) return "No locations.";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = formatLocations(result);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] std::string_view formatDiagnosticsFast(const cppan::Json& params) {
  if (!params.is_object() && !params.is_array()) return "No diagnostics.";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = formatDiagnostics(params);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
}  // namespace lsp
