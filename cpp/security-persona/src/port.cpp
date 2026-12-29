// Port of src.security.persona (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module persona;
namespace persona {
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
[[nodiscard]] std::string trim_js(std::string_view text) {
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
  return std::string(text.substr(begin, end - begin));
}
[[nodiscard]] cppan::PortError type_error(std::string message) { return cppan::PortError{"TypeError", std::move(message)}; }
[[nodiscard]] cppan::PortError plain_error(std::string message) { return cppan::PortError{"Error", std::move(message)}; }
[[nodiscard]] std::string base_cwd();
[[nodiscard]] std::string packaged_prompt(const char* name) {
  std::error_code ec;
  const auto exe = std::filesystem::read_symlink("/proc/self/exe", ec);
  if (!ec) {
    const auto root = exe.parent_path().parent_path().parent_path().parent_path();
    const auto candidate = root / "prompts" / name;
    if (std::filesystem::exists(candidate, ec)) return candidate.string();
  }
  return base_cwd() + "/prompts/" + name;
}
[[nodiscard]] std::string base_cwd() {
  std::error_code ec;
  const char* pwd = std::getenv("PWD");
  if (pwd != nullptr && *pwd != '\0') {
    auto canonical = std::filesystem::path(pwd).lexically_normal();
    if (!ec) return canonical.string();
    auto absolute = std::filesystem::absolute(pwd, ec);
    if (!ec) return absolute.string();
  }
  return std::filesystem::current_path(ec).string();
}
[[nodiscard]] std::string normalize_abs(std::string_view path) {
  std::vector<std::string> parts;
  std::size_t start = 0;
  while (start <= path.size()) {
    const std::size_t slash = path.find('/', start);
    const std::string seg = slash == std::string_view::npos ? std::string(path.substr(start))
                                                             : std::string(path.substr(start, slash - start));
    if (seg == "..") { if (!parts.empty()) parts.pop_back(); }
    else if (!seg.empty() && seg != ".") parts.push_back(seg);
    if (slash == std::string_view::npos) break;
    start = slash + 1;
  }
  std::string out = "/";
  for (std::size_t i = 0; i < parts.size(); ++i) { if (i > 0) out += "/"; out += parts[i]; }
  return out;
}
[[nodiscard]] std::string resolve_base(std::string_view base, std::string_view rel) {
  if (!rel.empty() && rel.front() == '/') return normalize_abs(rel);
  std::string effective(base);
  if (effective.empty()) effective = base_cwd();
  else if (effective.front() != '/') effective = base_cwd() + "/" + effective;
  return normalize_abs(effective + "/" + std::string(rel));
}
[[nodiscard]] std::string home_directory() {
  const char* home = std::getenv("HOME");
  if (home != nullptr && *home != '\0') return trim_js(home);
  const char* profile = std::getenv("USERPROFILE");
  if (profile != nullptr && *profile != '\0') return trim_js(profile);
  return "/";
}
[[nodiscard]] cppan::Result<std::string> expand_home_value(const Json* value) {
  if (value == nullptr) {
    return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'startsWith')"));
  }
  if (value->is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'startsWith')"));
  }
  if (!value->is_string()) {
    return cppan::unexpected(type_error("path.startsWith is not a function"));
  }
  const std::string& path = value->as_string();
  if (path == "~") return home_directory();
  if (path.size() >= 2 && path[0] == '~' && (path[1] == '/' || path[1] == '\\')) {
    return resolve_base(home_directory(), path.substr(2));
  }
  return path;
}
[[nodiscard]] std::string join_path(std::string_view dir, std::string_view file) {
  const std::string combined = std::string(dir) + "/" + std::string(file);
  if (!combined.empty() && combined.front() == '/') return normalize_abs(combined);
  std::vector<std::string> parts;
  std::size_t start = 0;
  while (start <= combined.size()) {
    const std::size_t slash = combined.find('/', start);
    const std::string seg = slash == std::string::npos ? combined.substr(start) : combined.substr(start, slash - start);
    if (seg == "..") { if (!parts.empty() && parts.back() != "..") parts.pop_back(); else parts.push_back(".."); }
    else if (!seg.empty() && seg != ".") parts.push_back(seg);
    if (slash == std::string::npos) break;
    start = slash + 1;
  }
  std::string out;
  for (std::size_t i = 0; i < parts.size(); ++i) { if (i > 0) out += "/"; out += parts[i]; }
  return out;
}
[[nodiscard]] std::optional<std::string> read_trimmed(const std::string& display_path) {
  std::string path = display_path;
  if (!path.empty() && path.front() != '/') path = base_cwd() + "/" + path;
  std::error_code ec;
  if (!std::filesystem::is_regular_file(path, ec)) return std::nullopt;
  std::ifstream input(path, std::ios::binary);
  if (!input) return std::nullopt;
  const std::string raw((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
  const std::string trimmed = trim_js(raw);
  if (trimmed.empty()) return std::nullopt;
  return trimmed;
}
[[nodiscard]] std::string describe_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  return result.ec == std::errc() ? std::string(buffer, result.ptr) : "NaN";
}
[[nodiscard]] cppan::Result<std::string> cwd_string(const Json& cwd) {
  if (cwd.is_string()) return cwd.as_string();
  if (cwd.is_null()) {
    return cppan::unexpected(type_error("The \"paths[0]\" argument must be of type string. Received null"));
  }
  if (cwd.is_number()) {
    return cppan::unexpected(type_error("The \"paths[0]\" argument must be of type string. Received type number (" +
                                        describe_number(cwd.as_number()) + ")"));
  }
  if (cwd.is_bool()) {
    return cppan::unexpected(type_error(
        std::string("The \"paths[0]\" argument must be of type string. Received type boolean (") +
        (cwd.as_bool() ? "true" : "false") + ")"));
  }
  if (cwd.is_array()) {
    return cppan::unexpected(type_error(
        "The \"paths[0]\" argument must be of type string. Received an instance of Array"));
  }
  return cppan::unexpected(type_error(
      "The \"paths[0]\" argument must be of type string. Received an instance of Object"));
}
struct OverlayDirs {
  std::string project;
  std::string user;
};
[[nodiscard]] cppan::Result<OverlayDirs> overlay_dirs(const Json& config, const Json& cwd) {
  const Json* user_raw = config.is_object() ? config.find("userPromptsDir") : nullptr;
  cppan::Result<std::string> expanded_user = expand_home_value(user_raw);
  if (!expanded_user) return cppan::unexpected(expanded_user.error());
  const Json* project_raw = config.is_object() ? config.find("projectPromptsDir") : nullptr;
  cppan::Result<std::string> expanded_project = expand_home_value(project_raw);
  if (!expanded_project) return cppan::unexpected(expanded_project.error());
  OverlayDirs dirs;
  if (!expanded_project->empty() && expanded_project->front() == '/') {
    dirs.project = normalize_abs(*expanded_project);
  } else {
    cppan::Result<std::string> cwd_text = cwd_string(cwd);
    if (!cwd_text) return cppan::unexpected(cwd_text.error());
    dirs.project = resolve_base(*cwd_text, *expanded_project);
  }
  if (!expanded_user->empty() && expanded_user->front() == '/') dirs.user = *expanded_user;
  else dirs.user = resolve_base(home_directory(), *expanded_user);
  return dirs;
}
struct PromptAsset {
  std::string name;
  std::string content;
  std::string source;
};
[[nodiscard]] std::optional<PromptAsset> resolve_prompt(const OverlayDirs& dirs) {
  for (const auto& lane : {std::pair<const char*, const std::string*>{"project", &dirs.project},
                           std::pair<const char*, const std::string*>{"user", &dirs.user}}) {
    const auto content = read_trimmed(join_path(*lane.second, "persona.md"));
    if (content) return PromptAsset{"persona", *content, lane.first};
  }
  const auto packaged = read_trimmed(packaged_prompt("persona.md"));
  if (!packaged) return std::nullopt;
  return PromptAsset{"persona", *packaged, "packaged"};
}
[[nodiscard]] bool persona_text_is_empty(const Json& config) {
  const Json* text = config.is_object() ? config.find("personaText") : nullptr;
  return text != nullptr && text->is_string() && text->as_string().empty();
}
}  // namespace
[[nodiscard]] std::string_view loadBundledPersonaFast() {
  static const std::optional<std::string> cached = read_trimmed(packaged_prompt("persona.md"));
  if (!cached) throw plain_error("dsh-pi: packaged prompt prompts/persona.md is missing");
  return *cached;
}
[[nodiscard]] std::string_view resolvePersonaFast(const cppan::Json& config, const cppan::Json& cwd) {
  static thread_local std::string storage;
  if (config.is_null()) throw type_error("Cannot read properties of null (reading 'personaText')");
  if (!persona_text_is_empty(config)) {
    const Json* text = config.is_object() ? config.find("personaText") : nullptr;
    if (text != nullptr && text->is_string()) return text->as_string();
    return {};
  }
  const cppan::Result<OverlayDirs> dirs = overlay_dirs(config, cwd);
  if (!dirs) throw cppan::PortError{dirs.error().type, dirs.error().message};
  const auto asset = resolve_prompt(*dirs);
  if (!asset) throw plain_error("dsh-pi: packaged prompt prompts/persona.md is missing");
  storage = asset->content;
  return storage;
}
[[nodiscard]] std::string_view describePersonaSourceFast(const cppan::Json& config, std::string_view cwd) {
  if (config.is_null()) throw type_error("Cannot read properties of null (reading 'personaText')");
  if (!persona_text_is_empty(config)) return "config personaText";
  const Json cwd_json = Json::string(std::string(cwd));
  const cppan::Result<OverlayDirs> dirs = overlay_dirs(config, cwd_json);
  if (!dirs) throw cppan::PortError{dirs.error().type, dirs.error().message};
  const auto asset = resolve_prompt(*dirs);
  if (asset && asset->source == "project") return "project prompt override";
  if (asset && asset->source == "user") return "user prompt override";
  return "packaged prompts/persona.md";
}
[[nodiscard]] cppan::Result<std::string> loadBundledPersona() {
  try {
    return std::string(loadBundledPersonaFast());
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<std::string> resolvePersona(const cppan::Json& config, const cppan::Json& cwd) {
  try {
    return std::string(resolvePersonaFast(config, cwd));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<std::string> describePersonaSource(const cppan::Json& config, std::string_view cwd) {
  try {
    return std::string(describePersonaSourceFast(config, cwd));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<cppan::Json> registerPromptSections(const cppan::Json& prompt, const cppan::Json& config) {
  (void)config;
  if (prompt.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'section')"));
  }
  return cppan::unexpected(type_error("prompt.section is not a function"));
}
}  // namespace persona
