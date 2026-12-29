// Port of src.evolution.skill-registry (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <optional>
#include <string>
#include <string_view>
#include <system_error>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module skill_registry;
namespace skill_registry {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque_function() { return Json::object({{"$opaque", Json::string("function")}}); }
[[nodiscard]] bool is_ws(char32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::optional<char32_t> next_cp(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3
                          : (first & 0xF8) == 0xF0 ? 4 : 0;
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
[[nodiscard]] std::string trim_js(std::string_view text) {
  std::size_t start = 0, end = text.size();
  while (start < end) {
    std::size_t probe = start;
    const auto cp = next_cp(text, probe);
    if (!cp.has_value() || !is_ws(*cp)) break;
    start = probe;
  }
  while (end > start) {
    std::size_t probe = end - 1;
    while (probe > start && (static_cast<unsigned char>(text[probe]) & 0xC0) == 0x80) --probe;
    const std::size_t cp_start = probe;
    const auto cp = next_cp(text, probe);
    if (!cp.has_value() || !is_ws(*cp)) break;
    end = cp_start;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::string append_cp(char32_t cp) {
  std::string out;
  if (cp < 0x80) {
    out.push_back(static_cast<char>(cp));
  } else if (cp < 0x800) {
    out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else if (cp < 0x10000) {
    out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else {
    out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  }
  return out;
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
[[nodiscard]] std::string home_directory() {
  const char* home = std::getenv("HOME");
  return home == nullptr ? "/" : std::string(home);
}
[[nodiscard]] std::string resolve_absolute(const std::string& input) {
  std::string expanded = trim_js(input);
  if (expanded == "~") expanded = home_directory();
  else if (expanded.size() >= 2 && expanded[0] == '~' && expanded[1] == '/') {
    expanded = normalize_posix(home_directory() + "/" + expanded.substr(2));
  }
  if (!expanded.empty() && expanded.front() == '/') return expanded;
  return normalize_posix(home_directory() + "/" + expanded);
}
struct ParsedCommand {
  std::vector<std::string> tokens;
  bool ok = true;
  std::string error;
};
[[nodiscard]] ParsedCommand parse_command_line(const std::string& command) {
  ParsedCommand parsed;
  std::string current;
  char32_t quote = 0;
  bool escaped = false, started = false;
  std::size_t index = 0;
  while (index < command.size()) {
    const std::size_t begin = index;
    const auto cp = next_cp(command, index);
    if (!cp.has_value()) break;
    const std::string piece = command.substr(begin, index - begin);
    if (escaped) {
      current += piece;
      escaped = false;
      started = true;
      continue;
    }
    if (*cp == '\\' && quote != '\'') {
      escaped = true;
      started = true;
      continue;
    }
    if (quote != 0) {
      if (*cp == quote) quote = 0;
      else current += piece;
      started = true;
      continue;
    }
    if (*cp == '"' || *cp == '\'') {
      quote = *cp;
      started = true;
      continue;
    }
    if (is_ws(*cp)) {
      if (started) {
        parsed.tokens.push_back(current);
        current.clear();
        started = false;
      }
      continue;
    }
    current += piece;
    started = true;
  }
  if (escaped) current += "\\";
  if (quote != 0) {
    parsed.ok = false;
    parsed.error = std::string("unterminated ") + append_cp(quote) + " in command: " + command;
    return parsed;
  }
  if (started) parsed.tokens.push_back(current);
  if (parsed.tokens.empty() || parsed.tokens[0].empty()) {
    parsed.ok = false;
    parsed.error = "command must not be empty";
  }
  return parsed;
}
[[nodiscard]] bool has_whitespace(std::string_view text) {
  std::size_t index = 0;
  while (index < text.size()) {
    const auto cp = next_cp(text, index);
    if (!cp.has_value()) break;
    if (is_ws(*cp)) return true;
  }
  return false;
}
[[nodiscard]] std::string json_stringify(std::string_view text) {
  std::string out = "\"";
  for (const char ch : text) {
    const unsigned char byte = static_cast<unsigned char>(ch);
    if (ch == '"') out += "\\\"";
    else if (ch == '\\') out += "\\\\";
    else if (ch == '\n') out += "\\n";
    else if (ch == '\r') out += "\\r";
    else if (ch == '\t') out += "\\t";
    else if (ch == '\b') out += "\\b";
    else if (ch == '\f') out += "\\f";
    else if (byte < 0x20) {
      static const char* digits = "0123456789abcdef";
      out += "\\u00";
      out.push_back(digits[(byte >> 4) & 0xF]);
      out.push_back(digits[byte & 0xF]);
    } else {
      out.push_back(ch);
    }
  }
  out.push_back('"');
  return out;
}
[[nodiscard]] const Json* field(const Json& value, const char* key) {
  return value.is_object() ? value.find(key) : nullptr;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> createSkillRegistryClient(const cppan::Json& config, std::string_view workspace) {
  if (config.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot read properties of null (reading 'evolutionServicePath')"});
  }
  const Json* raw_path = field(config, "evolutionServicePath");
  if (raw_path == nullptr) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot read properties of undefined (reading 'trim')"});
  }
  if (raw_path->is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'trim')"});
  }
  if (!raw_path->is_string()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "config.evolutionServicePath.trim is not a function"});
  }
  const std::string configured_path = trim_js(raw_path->as_string());
  std::string path;
  if (!configured_path.empty()) path = resolve_absolute(configured_path);
  std::error_code ec;
  const bool is_dir = !path.empty() && std::filesystem::is_directory(path, ec);
  const std::string workspace_cwd = is_dir ? path : std::string(workspace);
  const Json* raw_command = field(config, "evolutionCommand");
  if (raw_command == nullptr) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot read properties of undefined (reading 'trim')"});
  }
  if (raw_command->is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'trim')"});
  }
  if (!raw_command->is_string()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "config.evolutionCommand.trim is not a function"});
  }
  const std::string custom_command = trim_js(raw_command->as_string());
  std::optional<std::string> reason;
  std::optional<std::vector<std::string>> argv;
  if (!custom_command.empty()) {
    ParsedCommand parsed = parse_command_line(custom_command);
    if (parsed.ok) argv = std::move(parsed.tokens);
    else reason = parsed.error;
  } else if (path.empty()) {
    reason = "evolutionServicePath / DSH_PI_SKILL_REGISTRY_HOME is not configured";
  } else if (!is_dir) {
    reason = "SkillRegistry checkout not found: " + path;
  } else {
    argv = std::vector<std::string>{"uv", "run", "--directory", path, "skill-registry"};
  }
  const bool available = argv.has_value();
  std::string command_label;
  if (argv.has_value()) {
    for (std::size_t i = 0; i < argv->size(); ++i) {
      if (i != 0) command_label.push_back(' ');
      command_label += has_whitespace((*argv)[i]) ? json_stringify((*argv)[i]) : (*argv)[i];
    }
  } else if (!custom_command.empty()) {
    command_label = custom_command;
  } else if (path.empty()) {
    command_label = "skill-registry";
  } else {
    command_label = "uv run --directory <path> skill-registry";
  }
  Json::Object out;
  out.emplace_back("available", Json::boolean(available));
  if (reason.has_value()) out.emplace_back("reason", Json::string(*reason));
  out.emplace_back("path", Json::string(path.empty() ? configured_path : path));
  out.emplace_back("cwd", Json::string(workspace_cwd));
  out.emplace_back("commandLabel", Json::string(command_label));
  for (const char* name : {"probe", "usage", "promptShow", "promptImport", "promptFiles", "promptRollback",
                           "skillShow", "skillFiles", "stageProposal", "decideExperiment", "materializeSkill",
                           "rollbackSkill"}) {
    out.emplace_back(name, opaque_function());
  }
  return Json::object(std::move(out));
}
}  // namespace skill_registry
