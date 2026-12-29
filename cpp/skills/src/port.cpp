// Port of src.tools.skills (ts) as a C++20 module implementation unit; targets C++23.
module;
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
module skills;
namespace skills {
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
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] const Json* field(const Json* value, std::string_view name) {
  return value != nullptr && value->is_object() ? value->find(name) : nullptr;
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_number()) return std::to_string(static_cast<std::int64_t>(value->as_number()));
  return "";
}
[[nodiscard]] std::filesystem::path base_cwd() {
  std::error_code error;
  const char* pwd = std::getenv("PWD");
  if (pwd != nullptr && *pwd != '\0') {
    std::filesystem::path canonical = std::filesystem::path(pwd).lexically_normal();
    if (!error) return canonical;
    std::filesystem::path absolute = std::filesystem::absolute(pwd, error);
    if (!error) return absolute;
  }
  return std::filesystem::current_path(error);
}
[[nodiscard]] std::string normalize_absolute(std::string_view path) {
  std::vector<std::string> parts;
  std::size_t start = 0;
  while (start <= path.size()) {
    const std::size_t slash = path.find('/', start);
    const std::string segment = std::string(slash == std::string_view::npos ? path.substr(start)
                                                                           : path.substr(start, slash - start));
    if (segment == "..") { if (!parts.empty()) parts.pop_back(); }
    else if (!segment.empty() && segment != ".") parts.push_back(segment);
    if (slash == std::string_view::npos) break;
    start = slash + 1;
  }
  std::string result = "/";
  for (std::size_t index = 0; index < parts.size(); ++index) {
    if (index > 0) result += "/";
    result += parts[index];
  }
  return result;
}
[[nodiscard]] std::string strip_frontmatter(std::string_view raw) {
  const bool start = raw.starts_with("---\n") || raw.starts_with("---\r\n");
  if (!start) return std::string(raw);
  const std::size_t end = raw.find("\n---", 3);
  if (end == std::string_view::npos) return std::string(raw);
  const std::size_t after = raw.find('\n', end + 4);
  if (after == std::string_view::npos) return "";
  return std::string(raw.substr(after + 1));
}
[[nodiscard]] std::string dirname_string(std::string_view path) {
  std::size_t end = path.size();
  while (end > 1 && path[end - 1] == '/') --end;
  const std::string trimmed(path.substr(0, end));
  if (trimmed == "/") return "/";
  const std::size_t slash = trimmed.rfind('/');
  return slash == std::string::npos ? "." : slash == 0 ? "/" : trimmed.substr(0, slash);
}
[[nodiscard]] std::optional<std::string> find_skill_file(std::string_view relative, const Json& root) {
  const std::string base = base_cwd().string();
  const bool explicit_root = root.is_string();
  std::string current;
  if (explicit_root) {
    const std::string raw = root.as_string();
    current = !raw.empty() && raw.front() == '/' ? normalize_absolute(raw) : normalize_absolute(base + "/" + raw);
  } else {
    current = base;
  }
  for (;;) {
    const std::string candidate = normalize_absolute(current + "/skills/" + std::string(relative));
    std::error_code error;
    if (std::filesystem::exists(candidate, error)) return candidate;
    const std::string parent = dirname_string(current);
    if (parent == current) break;
    current = parent;
  }
  return std::nullopt;
}
[[nodiscard]] std::optional<Json> load_skill(const Json& skill, const Json& root) {
  const std::string relative = js_string(field(&skill, "file"));
  const auto path = find_skill_file(relative, root);
  if (!path) return std::nullopt;
  std::ifstream input(*path, std::ios::binary);
  if (!input) return std::nullopt;
  const std::string raw((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
  const std::string content = trim_js(strip_frontmatter(raw));
  if (content.empty()) return std::nullopt;
  return Json::object({{"name", Json::string(js_string(field(&skill, "name")))},
                       {"description", Json::string(js_string(field(&skill, "description")))},
                       {"content", Json::string(content)}, {"path", Json::string(*path)}});
}
[[nodiscard]] cppan::Result<Json> warn_logger(const Json& logger, std::string_view message) {
  if (logger.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'warn')"));
  }
  if (!logger.is_object()) return Json::null();
  const Json* warn = logger.find("warn");
  if (warn == nullptr || warn->is_null()) return Json::null();
  (void)message;
  return cppan::unexpected(type_error("logger.warn is not a function"));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> loadBundledSkill(const cppan::Json& skill, const cppan::Json& root) {
  if (skill.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'file')"));
  const auto loaded = load_skill(skill, root);
  if (!loaded) return opaque_undefined();
  return *loaded;
}
[[nodiscard]] cppan::Result<cppan::Json> registerBundledSkills(const cppan::Json& skills_surface,
                                                              const cppan::Json& logger) {
  static constexpr std::string_view files[] = {
      "dsh-workflow/SKILL.md", "context-management/SKILL.md", "system-prompts/SKILL.md",
      "semantic-compression/SKILL.md", "tool-prompt-optimization/SKILL.md",
  };
  static constexpr std::string_view names[] = {
      "dsh-workflow", "context-management", "system-prompts", "semantic-compression",
      "tool-prompt-optimization",
  };
  (void)skills_surface;
  Json::Array disposers;
  for (std::size_t index = 0; index < 5; ++index) {
    Json descriptor = Json::object({{"name", Json::string(std::string(names[index]))},
                                    {"file", Json::string(std::string(files[index]))}});
    const auto loaded = load_skill(descriptor, Json::null());
    if (!loaded) {
      const cppan::Result<Json> warned = warn_logger(logger, "missing");
      if (!warned.has_value()) return cppan::unexpected(warned.error());
      continue;
    }
    // JSON cannot carry callable skills.register; the original catches the call failure.
    const cppan::Result<Json> warned = warn_logger(logger, "refused");
    if (!warned.has_value()) return cppan::unexpected(warned.error());
  }
  return Json::array(std::move(disposers));
}
[[nodiscard]] cppan::Result<std::string> stripFrontmatter(std::string_view raw) { return strip_frontmatter(raw); }
}  // namespace skills
