// Port of src.evolution.targets (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <functional>
#include <cstdlib>
#include <filesystem>
#include <limits>
#include <map>
#include <set>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
#include "cppan/targets_support.hpp"
module targets;
namespace targets {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] cppan::PortError plain_error(std::string m) { return cppan::PortError{"Error", std::move(m)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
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
[[nodiscard]] double js_to_number(const Json* value) {
  if (value == nullptr) return std::numeric_limits<double>::quiet_NaN();
  if (value->is_null()) return 0.0;
  if (value->is_bool()) return value->as_bool() ? 1.0 : 0.0;
  if (value->is_number()) return value->as_number();
  if (value->is_string()) {
    const std::string& str = value->as_string();
    std::size_t start = 0, end = str.size();
    auto ws = [](char ch) { return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\v' || ch == '\f'; };
    while (start < end && ws(str[start])) ++start;
    while (end > start && ws(str[end - 1])) --end;
    const std::string trimmed = str.substr(start, end - start);
    if (trimmed.empty()) return 0.0;
    char* finish = nullptr;
    const double parsed = std::strtod(trimmed.c_str(), &finish);
    if (finish != nullptr && *finish == '\0') return parsed;
    return std::numeric_limits<double>::quiet_NaN();
  }
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] const Json* field(const Json& value, const char* key) {
  return value.is_object() ? value.find(key) : nullptr;
}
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
[[nodiscard]] std::size_t utf16_len(std::string_view text) {
  std::size_t units = 0, index = 0;
  while (index < text.size()) {
    const auto cp = next_cp(text, index);
    if (!cp.has_value()) break;
    units += *cp >= 0x10000 ? 2 : 1;
  }
  return units;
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
[[nodiscard]] std::string json_quote(std::string_view text) {
  std::string out;
  out.push_back('"');
  constexpr const char* HEX = "0123456789abcdef";
  for (char ch : text) {
    const unsigned char byte = static_cast<unsigned char>(ch);
    if (ch == '"') out += "\\\"";
    else if (ch == '\\') out += "\\\\";
    else if (ch == '\b') out += "\\b";
    else if (ch == '\f') out += "\\f";
    else if (ch == '\n') out += "\\n";
    else if (ch == '\r') out += "\\r";
    else if (ch == '\t') out += "\\t";
    else if (byte < 0x20) {
      out += "\\u00";
      out.push_back(HEX[byte >> 4]);
      out.push_back(HEX[byte & 0x0F]);
    } else {
      out.push_back(ch);
    }
  }
  out.push_back('"');
  return out;
}
[[nodiscard]] bool is_safe_relative(std::string_view path) {
  if (path.empty() || utf16_len(path) > 512 || path.front() == '/' || path.find('\\') != std::string_view::npos) return false;
  std::size_t index = 0;
  while (index < path.size()) {
    const std::size_t begin = index;
    const auto cp = next_cp(path, index);
    if (!cp.has_value()) break;
    (void)begin;
    if (static_cast<std::uint32_t>(*cp) <= 0x1F || static_cast<std::uint32_t>(*cp) == 0x7F) return false;
  }
  std::vector<std::string_view> segments;
  std::size_t start = 0;
  for (std::size_t i = 0; i <= path.size(); ++i) {
    if (i == path.size() || path[i] == '/') {
      const std::string_view segment = path.substr(start, i - start);
      if (segment.empty() || segment == "." || segment == "..") return false;
      segments.push_back(segment);
      start = i + 1;
    }
  }
  if (path.size() >= 2 && ((path[0] >= 'A' && path[0] <= 'Z') || (path[0] >= 'a' && path[0] <= 'z')) && path[1] == ':') return false;
  return true;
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
[[nodiscard]] std::string resolve_path(std::string_view path) {
  if (!path.empty() && path.front() == '/') return normalize_posix(path);
  std::string cwd;
  try { cwd = std::filesystem::current_path().string(); } catch (...) { cwd = "/"; }
  cwd.push_back('/');
  cwd.append(path);
  return normalize_posix(cwd);
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> fileLimits(const cppan::Json& config) {
  try {
    if (config.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'evolutionMaxFiles')"));
    const auto value = [&](const char* key) -> Json {
      const Json* found = field(config, key);
      return found == nullptr ? opaque_undefined() : js_numbers(*found);
    };
    Json::Object out;
    out.emplace_back("maxFiles", value("evolutionMaxFiles"));
    out.emplace_back("maxBytes", value("evolutionMaxBytes"));
    out.emplace_back("maxFileBytes", value("evolutionMaxFileBytes"));
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<bool> isSafeRelativeFile(std::string_view path) {
  return is_safe_relative(path);
}
[[nodiscard]] cppan::Result<std::map<std::string, std::string>> validateCandidateFiles(const cppan::Json& kind, const cppan::Json& raw, const cppan::Json& limits) {
  try {
    if (!raw.is_object()) {
      return cppan::unexpected(plain_error("candidate files must be a JSON object mapping paths to UTF-8 strings"));
    }
    const Json::Object& entries = raw.as_object();
    if (entries.empty()) return cppan::unexpected(plain_error("candidate files must not be empty"));
    if (limits.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'maxFiles')"));
    const Json* max_files = field(limits, "maxFiles");
    const double max_files_number = js_to_number(max_files);
    if (!(static_cast<double>(entries.size()) > max_files_number)) {
      // Continue when the comparison is false (including NaN).
    } else {
      return cppan::unexpected(plain_error("candidate has " + std::to_string(entries.size()) + " files, above the " +
          js_string(max_files) + "-file limit"));
    }
    const bool is_prompt = kind.is_string() && (kind.as_string() == "prompt" || kind.as_string() == "command");
    const bool is_skill = kind.is_string() && kind.as_string() == "skill";
    const Json* max_file_bytes = field(limits, "maxFileBytes");
    const Json* max_bytes = field(limits, "maxBytes");
    std::map<std::string, std::string> files;
    long long total_bytes = 0;
    for (const auto& [raw_path, value] : entries) {
      if (!value.is_string()) {
        return cppan::unexpected(plain_error("candidate file " + raw_path + " must be a string"));
      }
      if (is_prompt) {
        if (raw_path != "PROMPT.md") {
          return cppan::unexpected(plain_error(std::string(kind.as_string()) +
              " candidates must use the single file key \"PROMPT.md\""));
        }
        const std::string trimmed = trim_js(value.as_string());
        if (trimmed.empty()) return cppan::unexpected(plain_error("candidate prompt text must not be empty"));
      } else if (!is_safe_relative(raw_path)) {
        return cppan::unexpected(plain_error("candidate path " + json_quote(raw_path) + " is not a safe relative POSIX path"));
      }
      const long long bytes = static_cast<long long>(value.as_string().size());
      const double max_file = js_to_number(max_file_bytes);
      if (static_cast<double>(bytes) > max_file) {
        return cppan::unexpected(plain_error("candidate file " + raw_path + " is " + std::to_string(bytes) +
            " bytes, above the " + js_string(max_file_bytes) + "-byte limit"));
      }
      total_bytes += bytes;
      const double max_total = js_to_number(max_bytes);
      if (static_cast<double>(total_bytes) > max_total) {
        return cppan::unexpected(plain_error("candidate bundle exceeds the " + js_string(max_bytes) + "-byte limit"));
      }
      files[raw_path] = value.as_string();
    }
    if (is_skill && files.find("SKILL.md") == files.end()) {
      return cppan::unexpected(plain_error("skill candidates must include SKILL.md"));
    }
    return files;
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<std::string> skillFilePath(std::string_view directory, std::string_view relativePath) {
  if (!is_safe_relative(relativePath)) {
    return cppan::unexpected(plain_error("unsafe skill file path " + json_quote(relativePath)));
  }
  const std::string root = resolve_path(directory);
  std::string combined = root;
  if (combined.empty() || combined.back() != '/') combined.push_back('/');
  combined += relativePath;
  const std::string path = normalize_posix(combined);
  bool inside = false;
  if (root == "/") inside = path.starts_with("/") && path.size() > 1;
  else inside = path.starts_with(root + "/");
  if (!inside) {
    return cppan::unexpected(plain_error("skill file path escapes " + std::string(directory)));
  }
  return path;
}

namespace {
using cppan::Json;

[[nodiscard]] bool valid_utf8(std::string_view text) {
  std::size_t i = 0;
  while (i < text.size()) {
    const unsigned char c = static_cast<unsigned char>(text[i]);
    if (c < 0x80) { ++i; continue; }
    std::size_t len = 0;
    unsigned int cp = 0;
    if ((c & 0xE0) == 0xC0) { len = 2; cp = c & 0x1F; }
    else if ((c & 0xF0) == 0xE0) { len = 3; cp = c & 0x0F; }
    else if ((c & 0xF8) == 0xF0) { len = 4; cp = c & 0x07; }
    else return false;
    if (i + len > text.size()) return false;
    for (std::size_t k = 1; k < len; ++k) {
      const unsigned char n = static_cast<unsigned char>(text[i + k]);
      if ((n & 0xC0) != 0x80) return false;
      cp = (cp << 6) | (n & 0x3F);
    }
    if ((len == 2 && cp < 0x80) || (len == 3 && cp < 0x800) || (len == 4 && cp < 0x10000) || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF)) return false;
    i += len;
  }
  return true;
}

[[nodiscard]] std::string t_cfg_string(const Json& config, const char* key, const std::string& fallback = "") {
  if (!config.is_object()) return fallback;
  const Json* value = config.find(key);
  return value != nullptr && value->is_string() ? value->as_string() : fallback;
}
[[nodiscard]] double t_cfg_number(const Json& config, const char* key, double fallback = 0.0) {
  if (!config.is_object()) return fallback;
  const Json* value = config.find(key);
  return value != nullptr && value->is_number() ? value->as_number() : fallback;
}
[[nodiscard]] bool t_is_abs(const std::string& p) { return !p.empty() && p.front() == '/'; }
[[nodiscard]] std::string t_resolve(const std::string& base, const std::string& path) {
  return dshfs::resolve_parts({base, path});
}
[[nodiscard]] std::string t_join(const std::string& a, const std::string& b) {
  return dshfs::resolve_parts({a, b});
}
[[nodiscard]] Json t_overlay_dirs(const Json& config, const std::string& cwd,
                                  std::optional<std::string_view> home_override = std::nullopt) {
  const std::string home = home_override.has_value() ? std::string(*home_override) : dshfs::home_directory();
  const std::string project_raw = dshfs::expand_home_path_for(t_cfg_string(config, "projectPromptsDir", ""), home);
  const std::string user_raw = dshfs::expand_home_path_for(t_cfg_string(config, "userPromptsDir", ""), home);
  const std::string project = t_resolve(cwd, project_raw);
  const std::string user = t_is_abs(user_raw) ? dshfs::resolve_path(user_raw) : t_resolve(home, user_raw);
  Json::Object out;
  out.emplace_back("project", Json::string(project));
  out.emplace_back("user", Json::string(user));
  return Json::object(std::move(out));
}
[[nodiscard]] std::string t_safe_prompt_name(const std::string& raw) {
  std::string normalized = trim_js(raw);
  for (char& ch : normalized) if (ch == '\\') ch = '/';
  bool invalid = normalized.empty() || normalized.front() == '/';
  if (!invalid) {
    std::size_t start = 0;
    while (start <= normalized.size()) {
      const std::size_t slash = normalized.find('/', start);
      const std::string part = slash == std::string::npos ? normalized.substr(start) : normalized.substr(start, slash - start);
      if (part.empty() || part == "." || part == "..") { invalid = true; break; }
      if (slash == std::string::npos) break;
      start = slash + 1;
    }
  }
  if (invalid) throw plain_error("dsh-pi: invalid prompt name " + json_quote(raw));
  return normalized;
}
[[nodiscard]] std::optional<std::string> t_read_prompt_file(const std::string& path) {
  std::ifstream input(path, std::ios::binary);
  if (!input) return std::nullopt;
  std::string raw((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
  const std::string trimmed = trim_js(raw);
  if (trimmed.empty()) return std::nullopt;
  return trimmed;
}
[[nodiscard]] Json t_make_asset(const std::string& name, const std::string& content, const std::string& path, const std::string& source) {
  Json::Object out;
  out.emplace_back("name", Json::string(name));
  out.emplace_back("content", Json::string(content));
  out.emplace_back("path", Json::string(path));
  out.emplace_back("source", Json::string(source));
  return Json::object(std::move(out));
}
[[nodiscard]] std::string t_package_start(const Json& root) {
  if (root.is_string()) {
    const std::string raw = root.as_string();
    if (!raw.empty() && raw.front() == '/') return dshfs::resolve_path(raw);
    return dshfs::resolve_parts({dshfs::base_cwd(), raw});
  }
  return dshfs::base_cwd();
}
[[nodiscard]] std::optional<std::string> t_find_package_path(std::string_view relative, const Json& root) {
  std::string current = t_package_start(root);
  for (;;) {
    const std::string candidate = dshfs::resolve_parts({current, relative});
    std::error_code ec;
    if (std::filesystem::exists(candidate, ec)) return candidate;
    const std::size_t slash = current.rfind('/');
    if (slash == std::string::npos || slash == 0) break;
    const std::string parent = current.substr(0, slash);
    if (parent == current) break;
    current = parent;
  }
  return std::nullopt;
}
[[nodiscard]] std::optional<Json> t_resolve_prompt_asset(const std::string& name, const Json& dirs, const Json& root) {
  const std::string safe = t_safe_prompt_name(name);
  for (const char* lane : {"project", "user"}) {
    const Json* dir_value = dirs.is_object() ? dirs.find(lane) : nullptr;
    if (dir_value == nullptr || !dir_value->is_string() || dir_value->as_string().empty()) continue;
    const std::string path = t_join(dir_value->as_string(), safe + ".md");
    if (const auto content = t_read_prompt_file(path); content.has_value()) return t_make_asset(safe, *content, path, lane);
  }
  const auto packaged_path = t_find_package_path("prompts/" + safe + ".md", root);
  if (!packaged_path.has_value()) return std::nullopt;
  if (const auto content = t_read_prompt_file(*packaged_path); content.has_value()) return t_make_asset(safe, *content, *packaged_path, "packaged");
  return std::nullopt;
}
void t_collect_prompt_names(const std::string& dir, const std::string& prefix, std::vector<std::string>& names) {
  std::error_code ec;
  std::filesystem::directory_iterator it(dir, ec);
  if (ec) return;
  struct Item { std::string name; bool dir; bool file; };
  std::vector<Item> entries;
  for (; it != std::filesystem::directory_iterator(); it.increment(ec)) {
    if (ec) break;
    const std::string name = it->path().filename().string();
    std::error_code sec;
    const auto status = it->symlink_status(sec);
    if (sec) continue;
    entries.push_back({name, std::filesystem::is_directory(status), std::filesystem::is_regular_file(status)});
  }
  std::sort(entries.begin(), entries.end(), [](const Item& a, const Item& b) { return a.name < b.name; });
  for (const Item& entry : entries) {
    if (entry.name.empty() || entry.name[0] == '.') continue;
    const std::string rel = prefix.empty() ? entry.name : prefix + "/" + entry.name;
    if (entry.dir) t_collect_prompt_names(t_join(dir, entry.name), rel, names);
    else if (entry.file && entry.name.size() >= 3 && entry.name.compare(entry.name.size() - 3, 3, ".md") == 0) names.push_back(rel.substr(0, rel.size() - 3));
  }
}
[[nodiscard]] std::vector<std::string> t_builtin_prompt_names(const Json& root) {
  std::vector<std::string> names;
  const auto dir = t_find_package_path("prompts", root);
  if (!dir.has_value()) return names;
  t_collect_prompt_names(*dir, "", names);
  return names;
}
[[nodiscard]] std::string t_load_prompt(const std::string& name, const Json& dirs, const Json& root) {
  const auto asset = t_resolve_prompt_asset(name, dirs, root);
  if (!asset.has_value()) throw plain_error("dsh-pi: packaged prompt prompts/" + name + ".md is missing");
  const Json* content = asset->find("content");
  return content != nullptr && content->is_string() ? content->as_string() : "";
}
[[nodiscard]] bool t_is_dir(const std::string& path) {
  struct stat info {};
  return ::lstat(path.c_str(), &info) == 0 && S_ISDIR(info.st_mode) && !S_ISLNK(info.st_mode);
}
[[nodiscard]] bool t_is_symlink(const std::string& path) {
  struct stat info {};
  return ::lstat(path.c_str(), &info) == 0 && S_ISLNK(info.st_mode);
}
[[nodiscard]] std::string t_shared_skills_root(std::string_view home, const Json& env) {
  std::string configured;
  if (env.is_object()) {
    const Json* value = env.find("DSH_PI_GENERAL_SKILLS_DIR");
    if (value != nullptr && value->is_string()) configured = trim_js(value->as_string());
  }
  if (!configured.empty()) return dshfs::resolve_path(dshfs::expand_home_path_for(configured, home));
  return dshfs::resolve_parts({home, ".agents", "skills"});
}
[[nodiscard]] Json t_skill_roots_impl(const Json& config, const std::string& cwd, std::string_view home, const Json& env) {
  const std::string configured = trim_js(t_cfg_string(config, "evolutionSkillsRoot", ""));
  Json::Array out;
  if (!configured.empty()) {
    const std::string expanded = dshfs::expand_home_path_for(configured, home);
    const std::string root = t_is_abs(expanded) ? dshfs::resolve_path(expanded) : t_resolve(cwd, expanded);
    Json::Object item;
    item.emplace_back("scope", Json::string("user"));
    item.emplace_back("root", Json::string(root));
    out.push_back(Json::object(std::move(item)));
    return Json::array(std::move(out));
  }
  std::set<std::string> seen;
  std::vector<std::pair<std::string, std::string>> roots;
  roots.push_back({"project", t_resolve(cwd, ".agents/skills")});
  roots.push_back({"user", t_shared_skills_root(home, env)});
  for (const auto& [scope, candidate] : roots) {
    const std::string canonical = dshfs::resolve_path(candidate);
    std::error_code ec;
    if (seen.count(canonical) != 0 || !std::filesystem::exists(canonical, ec)) continue;
    seen.insert(canonical);
    Json::Object item;
    item.emplace_back("scope", Json::string(scope));
    item.emplace_back("root", Json::string(canonical));
    out.push_back(Json::object(std::move(item)));
  }
  return Json::array(std::move(out));
}
[[nodiscard]] std::string t_slice_utf16(const std::string& text, std::size_t max_units) {
  std::size_t units = 0, index = 0;
  while (index < text.size()) {
    const unsigned char first = static_cast<unsigned char>(text[index]);
    const std::size_t len = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 1;
    const std::size_t add = len == 4 ? 2 : 1;
    if (units + add > max_units) break;
    units += add;
    index += len;
  }
  return text.substr(0, index);
}
[[nodiscard]] std::string t_skill_description(const std::string& directory) {
  std::ifstream input(t_join(directory, "SKILL.md"), std::ios::binary);
  if (!input) return "skill";
  std::string head((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
  head = t_slice_utf16(head, 4000);
  std::optional<std::string> description;
  std::size_t pos = 0;
  if (head.rfind("---", 0) == 0) {
    std::size_t first_end = head.find('\n');
    if (first_end != std::string::npos) {
      const std::size_t body_start = first_end + 1;
      std::size_t close = head.find("\n---", body_start);
      if (close != std::string::npos) {
        const std::string meta = head.substr(body_start, close - body_start);
        std::size_t start = 0;
        while (start <= meta.size()) {
          std::size_t nl = meta.find('\n', start);
          std::string line = meta.substr(start, (nl == std::string::npos ? meta.size() : nl) - start);
          if (!line.empty() && line.back() == '\r') line.pop_back();
          if (line.rfind("description:", 0) == 0) {
            std::string value = trim_js(line.substr(12));
            if (!value.empty()) { description = value; break; }
          }
          if (nl == std::string::npos) break;
          start = nl + 1;
        }
      }
    }
  }
  if (!description.has_value()) return "skill";
  std::string text = trim_js(*description);
  if (!text.empty() && (text.front() == '\'' || text.front() == '"')) text.erase(text.begin());
  if (!text.empty() && (text.back() == '\'' || text.back() == '"')) text.pop_back();
  if (text.empty()) return "skill";
  return t_slice_utf16(text, 120);
}
[[nodiscard]] Json t_list_skill_targets(const Json& config, const std::string& cwd, std::string_view home, const Json& env) {
  Json::Array targets;
  std::set<std::string> claimed;
  const Json roots = t_skill_roots_impl(config, cwd, home, env);
  for (const Json& lane : roots.as_array()) {
    const std::string root = lane.find("root")->as_string();
    const std::string scope = lane.find("scope")->as_string();
    std::error_code ec;
    if (!std::filesystem::is_directory(root, ec)) continue;
    std::vector<std::string> entries;
    std::filesystem::directory_iterator it(root, ec);
    if (ec) continue;
    for (; it != std::filesystem::directory_iterator(); it.increment(ec)) {
      if (ec) break;
      entries.push_back(it->path().filename().string());
    }
    std::sort(entries.begin(), entries.end());
    for (const std::string& name : entries) {
      if (name.empty() || name[0] == '.' || claimed.count(name) != 0) continue;
      const std::string directory = t_join(root, name);
      std::error_code sec;
      const auto status = std::filesystem::symlink_status(directory, sec);
      if (sec) continue;
      if (!std::filesystem::is_directory(status) && !std::filesystem::is_symlink(status)) continue;
      if (!t_is_dir(directory)) continue;
      if (!std::filesystem::exists(t_join(directory, "SKILL.md"), sec)) continue;
      claimed.insert(name);
      Json::Object target;
      target.emplace_back("id", Json::string("skill:" + name));
      target.emplace_back("kind", Json::string("skill"));
      target.emplace_back("name", Json::string(name));
      target.emplace_back("scope", Json::string(scope));
      target.emplace_back("path", Json::string(directory));
      target.emplace_back("description", Json::string(t_skill_description(directory)));
      targets.push_back(Json::object(std::move(target)));
    }
  }
  return Json::array(std::move(targets));
}
// minimal prompt command loading for listEvolutionTargets
[[nodiscard]] std::string t_cmds_trim(const std::string& value) { return trim_js(value); }
[[nodiscard]] std::string t_lower(std::string value) { for (char& ch : value) if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch + 32); return value; }
struct TFrontmatter { std::map<std::string, std::string> meta; std::string body; };
[[nodiscard]] TFrontmatter t_split_frontmatter(std::string content) {
  TFrontmatter out;
  if (content.size() >= 3 && static_cast<unsigned char>(content[0]) == 0xEF && static_cast<unsigned char>(content[1]) == 0xBB && static_cast<unsigned char>(content[2]) == 0xBF) content.erase(0, 3);
  if (content.rfind("---", 0) != 0) { out.body = content; return out; }
  std::size_t line_end = content.find('\n');
  if (line_end == std::string::npos) { out.body = content; return out; }
  std::size_t first_end = line_end;
  if (first_end > 0 && content[first_end - 1] == '\r') --first_end;
  if (content.substr(0, first_end) != "---") { out.body = content; return out; }
  const std::size_t meta_start = line_end + 1;
  std::size_t search = meta_start;
  while (true) {
    std::size_t close = content.find("---", search);
    if (close == std::string::npos) { out.body = content; return out; }
    if (!(close == meta_start || content[close - 1] == '\n')) { search = close + 1; continue; }
    std::size_t end_meta = close;
    if (end_meta > meta_start && content[end_meta - 1] == '\n') --end_meta;
    if (end_meta > meta_start && content[end_meta - 1] == '\r') --end_meta;
    const std::string meta_block = content.substr(meta_start, end_meta - meta_start);
    std::size_t line_start = 0;
    while (line_start <= meta_block.size()) {
      std::size_t nl = meta_block.find('\n', line_start);
      std::string line = meta_block.substr(line_start, (nl == std::string::npos ? meta_block.size() : nl) - line_start);
      if (!line.empty() && line.back() == '\r') line.pop_back();
      const std::string trimmed = t_cmds_trim(line);
      if (!trimmed.empty() && ((trimmed[0] >= 'A' && trimmed[0] <= 'Z') || (trimmed[0] >= 'a' && trimmed[0] <= 'z'))) {
        std::size_t i = 1;
        while (i < trimmed.size() && ((trimmed[i] >= 'A' && trimmed[i] <= 'Z') || (trimmed[i] >= 'a' && trimmed[i] <= 'z') || (trimmed[i] >= '0' && trimmed[i] <= '9') || trimmed[i] == '_' || trimmed[i] == '-')) ++i;
        std::size_t colon = i;
        while (colon < trimmed.size() && (trimmed[colon] == ' ' || trimmed[colon] == '\t')) ++colon;
        if (colon < trimmed.size() && trimmed[colon] == ':') {
          std::string value = t_cmds_trim(trimmed.substr(colon + 1));
          if (!value.empty() && (value.front() == '\'' || value.front() == '"')) value.erase(value.begin());
          if (!value.empty() && (value.back() == '\'' || value.back() == '"')) value.pop_back();
          out.meta[t_lower(trimmed.substr(0, i))] = value;
        }
      }
      if (nl == std::string::npos) break;
      line_start = nl + 1;
    }
    std::size_t body_start = close + 3;
    if (body_start < content.size() && content[body_start] == '\r') ++body_start;
    if (body_start < content.size() && content[body_start] == '\n') ++body_start;
    out.body = content.substr(body_start);
    return out;
  }
}
[[nodiscard]] bool t_valid_cmd_name(const std::string& name) {
  if (name.empty() || name.size() > 48) return false;
  if (!((name[0] >= 'a' && name[0] <= 'z') || (name[0] >= '0' && name[0] <= '9'))) return false;
  for (char ch : name) if (!((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '_' || ch == '-')) return false;
  return true;
}
[[nodiscard]] std::optional<Json> t_read_command_item(const std::string& file, const std::string& scope, const std::string& prefix, double max_bytes, double max_body) {
  std::ifstream input(file, std::ios::binary);
  if (!input) return std::nullopt;
  std::string content((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
  if (static_cast<double>(content.size()) > max_bytes) return std::nullopt;
  TFrontmatter fm = t_split_frontmatter(content);
  std::string base = file;
  const std::size_t sep = base.find_last_of("/\\");
  if (sep != std::string::npos) base = base.substr(sep + 1);
  if (base.size() >= 3 && t_lower(base.substr(base.size() - 3)) == ".md") base.erase(base.size() - 3);
  auto meta_name = fm.meta.find("name");
  std::string raw = t_lower(t_cmds_trim(meta_name != fm.meta.end() ? meta_name->second : base));
  if (!t_valid_cmd_name(raw)) return std::nullopt;
  const std::string trimmed = t_cmds_trim(fm.body);
  if (trimmed.empty()) return std::nullopt;
  if (static_cast<double>(dshfs::utf16_length(trimmed)) > max_body) return std::nullopt;
  std::string first_line;
  std::size_t start = 0;
  while (start <= trimmed.size()) {
    std::size_t nl = trimmed.find('\n', start);
    std::string line = t_cmds_trim(trimmed.substr(start, (nl == std::string::npos ? trimmed.size() : nl) - start));
    if (!line.empty() && !(line.size() >= 3 && line.compare(0, 3, "```") == 0)) { first_line = line; break; }
    if (nl == std::string::npos) break;
    start = nl + 1;
  }
  std::string described;
  auto meta_desc = fm.meta.find("description");
  if (meta_desc != fm.meta.end()) described = t_cmds_trim(meta_desc->second);
  std::string description;
  if (!described.empty()) description = described;
  else {
    std::size_t i = 0;
    while (i < first_line.size() && first_line[i] == '#') ++i;
    while (i < first_line.size() && (first_line[i] == ' ' || first_line[i] == '\t')) ++i;
    description = t_cmds_trim(first_line.substr(i));
  }
  description = t_slice_utf16(description, 160);
  if (description.empty()) description = "Run the " + raw + " prompt.";
  Json::Object out;
  out.emplace_back("name", Json::string(raw));
  out.emplace_back("command", Json::string(prefix + raw));
  out.emplace_back("description", Json::string(description));
  out.emplace_back("body", Json::string(trimmed));
  out.emplace_back("path", Json::string(file));
  out.emplace_back("scope", Json::string(scope));
  return Json::object(std::move(out));
}
[[nodiscard]] std::vector<Json> t_command_items(const Json& config, const std::string& cwd) {
  const std::string project_expanded = dshfs::expand_home_path(t_cfg_string(config, "projectCommandsDir", ""));
  const std::string user_expanded = dshfs::expand_home_path(t_cfg_string(config, "userCommandsDir", ""));
  const std::string project_dir = t_resolve(cwd, project_expanded);
  const std::string user_dir = t_is_abs(user_expanded) ? dshfs::resolve_path(user_expanded) : t_resolve(dshfs::home_directory(), user_expanded);
  std::string prefix = "dsh-";
  double max_bytes = 64000.0, max_body = 32000.0, max_files = 32.0;
  if (config.is_object()) {
    if (const Json* p = config.find("promptCommandPrefix"); p != nullptr && p->is_string()) prefix = p->as_string();
    if (const Json* mb = config.find("customCommandMaxBytes"); mb != nullptr && mb->is_number()) max_bytes = mb->as_number();
    if (const Json* mbc = config.find("customCommandMaxBodyChars"); mbc != nullptr && mbc->is_number()) max_body = mbc->as_number();
    if (const Json* mf = config.find("customCommandMaxFiles"); mf != nullptr && mf->is_number()) max_files = mf->as_number();
  }
  std::vector<Json> items;
  std::set<std::string> claimed;
  for (const auto& [scope, dir] : {std::pair<std::string, std::string>{"project", project_dir}, std::pair<std::string, std::string>{"user", user_dir}}) {
    std::error_code ec;
    if (!std::filesystem::is_directory(dir, ec)) continue;
    std::vector<std::string> entries;
    std::filesystem::directory_iterator it(dir, ec);
    if (ec) continue;
    for (; it != std::filesystem::directory_iterator(); it.increment(ec)) {
      if (ec) break;
      entries.push_back(it->path().filename().string());
    }
    std::sort(entries.begin(), entries.end());
    for (const std::string& entry : entries) {
      if (entry.empty() || entry[0] == '.') continue;
      const std::string lower = t_lower(entry);
      if (lower.size() < 3 || lower.compare(lower.size() - 3, 3, ".md") != 0) continue;
      const std::string file = dshfs::resolve_parts({dir, entry});
      const auto parsed = t_read_command_item(file, scope, prefix, max_bytes, max_body);
      if (!parsed.has_value()) continue;
      const Json* cmd = parsed->find("command");
      const std::string key = cmd != nullptr && cmd->is_string() ? cmd->as_string() : "";
      if (claimed.count(key) != 0) continue;
      claimed.insert(key);
      items.push_back(*parsed);
    }
  }
  if (max_files >= 0.0 && static_cast<double>(items.size()) > max_files) {
    const std::size_t keep = static_cast<std::size_t>(max_files);
    if (keep < items.size()) items.resize(keep);
  }
  return items;
}
[[nodiscard]] Json t_list_targets_impl(const Json& config, const std::string& cwd, std::string_view home, const Json& env, const Json& packageRoot) {
  Json::Array targets;
  const Json overlays = t_overlay_dirs(config, cwd, home);
  for (const std::string& name : t_builtin_prompt_names(packageRoot)) {
    const auto asset = t_resolve_prompt_asset(name, overlays, packageRoot);
    if (!asset.has_value()) continue;
    const std::string source = asset->find("source")->as_string();
    const std::string scope = source == "user" ? "user" : "project";
    const std::string label = source == "project" ? "project override" : source == "user" ? "user override" : "packaged";
    Json::Object target;
    target.emplace_back("id", Json::string("prompt:" + name));
    target.emplace_back("kind", Json::string("prompt"));
    target.emplace_back("name", Json::string(name));
    target.emplace_back("scope", Json::string(scope));
    if (const Json* path = asset->find("path"); path != nullptr) target.emplace_back("path", *path);
    target.emplace_back("description", Json::string("system prompt · " + label));
    targets.push_back(Json::object(std::move(target)));
  }
  for (const Json& command : t_command_items(config, cwd)) {
    const Json* name = command.find("name");
    const Json* scope = command.find("scope");
    const Json* path = command.find("path");
    const Json* command_name = command.find("command");
    Json::Object target;
    target.emplace_back("id", Json::string("command:" + scope->as_string() + ":" + name->as_string()));
    target.emplace_back("kind", Json::string("command"));
    target.emplace_back("name", *name);
    target.emplace_back("scope", *scope);
    target.emplace_back("path", *path);
    target.emplace_back("description", Json::string("prompt command /" + command_name->as_string()));
    targets.push_back(Json::object(std::move(target)));
  }
  for (const Json& target : t_list_skill_targets(config, cwd, home, env).as_array()) targets.push_back(target);
  return Json::array(std::move(targets));
}
[[nodiscard]] std::string t_read_text_or_throw(const std::string& path) {
  std::ifstream input(path, std::ios::binary);
  if (!input) throw plain_error("could not read " + path + ": ENOENT: no such file or directory, open '" + path + "'");
  return std::string((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
}
[[nodiscard]] Json t_skill_bundle_directory(const Json& target) {
  const Json* path_field = target.is_object() ? target.find("path") : nullptr;
  const std::string id = target.is_object() && target.find("id") != nullptr ? target.find("id")->as_string() : "";
  if (path_field == nullptr || !path_field->is_string()) throw plain_error("skill target " + id + " has no directory");
  const std::string path = path_field->as_string();
  struct stat info {};
  if (::lstat(path.c_str(), &info) != 0 || !S_ISDIR(info.st_mode)) throw plain_error("skill target " + id + " directory is missing: " + path);
  if (S_ISLNK(info.st_mode)) throw plain_error("refusing to evolve symlinked skill directory " + path);
  return *path_field;
}
void t_walk_skill_dir(const std::string& directory, const std::string& current, const Json& limits, std::map<std::string, std::string>& files, long long& total_bytes) {
  std::error_code ec;
  std::filesystem::directory_iterator it(current, ec);
  if (ec) throw plain_error("could not read skill directory " + current + ": " + ec.message());
  std::vector<std::string> entries;
  for (; it != std::filesystem::directory_iterator(); it.increment(ec)) {
    if (ec) break;
    entries.push_back(it->path().filename().string());
  }
  std::sort(entries.begin(), entries.end());
  const double max_files = js_to_number(field(limits, "maxFiles"));
  const double max_bytes = js_to_number(field(limits, "maxBytes"));
  const double max_file_bytes = js_to_number(field(limits, "maxFileBytes"));
  for (const std::string& name : entries) {
    if (name.empty() || name[0] == '.') continue;
    const std::string full = t_join(current, name);
    struct stat info {};
    if (::lstat(full.c_str(), &info) != 0) continue;
    if (S_ISLNK(info.st_mode)) continue;
    if (S_ISDIR(info.st_mode)) { t_walk_skill_dir(directory, full, limits, files, total_bytes); continue; }
    if (!S_ISREG(info.st_mode)) continue;
    std::string rel = dshfs::relative_path(directory, full);
    for (char& ch : rel) if (ch == '\\') ch = '/';
    if (rel.size() > 512) throw plain_error("skill file path is too long: " + rel);
    if (static_cast<double>(info.st_size) > max_file_bytes) {
      throw plain_error("skill file " + rel + " is " + js_number(static_cast<double>(info.st_size)) + " bytes, above the " + js_number(max_file_bytes) + "-byte limit");
    }
    std::ifstream input(full, std::ios::binary);
    std::string bytes((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
    if (bytes.find('\0') != std::string::npos) {
      throw plain_error("skill file " + rel + " is binary; the evolution optimizer protocol supports UTF-8 text bundles only");
    }
    if (!valid_utf8(bytes) || bytes.find("\xEF\xBF\xBD") != std::string::npos) {
      throw plain_error("skill file " + rel + " is not valid UTF-8; the evolution optimizer protocol supports UTF-8 text bundles only");
    }
    if (static_cast<double>(files.size()) >= max_files) {
      throw plain_error("skill bundle " + directory + " has more than " + js_number(max_files) + " text files");
    }
    total_bytes += static_cast<long long>(bytes.size());
    if (static_cast<double>(total_bytes) > max_bytes) {
      throw plain_error("skill bundle " + directory + " exceeds the " + js_number(max_bytes) + "-byte limit");
    }
    files[rel] = bytes;
  }
}
}  // namespace

[[nodiscard]] cppan::Result<cppan::Json> skillRoots(const cppan::Json& config, std::string_view cwd, std::string_view home, const cppan::Json& env) {
  try { return t_skill_roots_impl(config, std::string(cwd), home, env); }
  catch (const cppan::PortError& error) { return cppan::unexpected(error); }
}
[[nodiscard]] cppan::Result<cppan::Json> listEvolutionTargets(const cppan::Json& config, std::string_view cwd, std::string_view home, const cppan::Json& env, const cppan::Json& packageRoot) {
  try { return t_list_targets_impl(config, std::string(cwd), home, env, packageRoot); }
  catch (const cppan::PortError& error) { return cppan::unexpected(error); }
}
[[nodiscard]] cppan::Result<cppan::Json> resolveEvolutionTarget(const cppan::Json& config, std::string_view cwd, std::string_view id, std::string_view home, const cppan::Json& env, const cppan::Json& packageRoot) {
  try {
    const Json targets = t_list_targets_impl(config, std::string(cwd), home, env, packageRoot);
    for (const Json& item : targets.as_array()) {
      const Json* item_id = item.find("id");
      if (item_id != nullptr && item_id->is_string() && item_id->as_string() == id) return item;
    }
    std::vector<std::string> available;
    for (std::size_t i = 0; i < targets.as_array().size() && i < 12; ++i) {
      const Json* item_id = targets.as_array()[i].find("id");
      if (item_id != nullptr && item_id->is_string()) available.push_back(item_id->as_string());
    }
    std::string hint = "no targets are discoverable";
    if (!available.empty()) {
      hint = "available: ";
      for (std::size_t i = 0; i < available.size(); ++i) { if (i) hint += ", "; hint += available[i]; }
    }
    throw plain_error("unknown evolution target " + json_quote(id) + " (" + hint + ")");
  } catch (const cppan::PortError& error) { return cppan::unexpected(error); }
}
[[nodiscard]] cppan::Result<std::map<std::string, std::string>> readSkillFiles(std::string_view directory, const cppan::Json& limits) {
  try {
    std::map<std::string, std::string> files;
    long long total_bytes = 0;
    t_walk_skill_dir(std::string(directory), std::string(directory), limits, files, total_bytes);
    return files;
  } catch (const cppan::PortError& error) { return cppan::unexpected(error); }
}
[[nodiscard]] cppan::Result<std::map<std::string, std::string>> readTargetBaseFiles(const cppan::Json& target, const cppan::Json& config, std::string_view cwd, const cppan::Json& packageRoot) {
  try {
    const std::string kind = t_cfg_string(target, "kind", "");
    if (kind == "prompt") {
      const std::string name = t_cfg_string(target, "name", "");
      const auto asset = t_resolve_prompt_asset(name, t_overlay_dirs(config, std::string(cwd)), packageRoot);
      if (!asset.has_value()) throw plain_error("prompt asset prompts/" + name + ".md is missing");
      std::map<std::string, std::string> files;
      files["PROMPT.md"] = asset->find("content")->as_string();
      return files;
    }
    if (kind == "command") {
      const Json* path = target.is_object() ? target.find("path") : nullptr;
      const std::string id = t_cfg_string(target, "id", "");
      if (path == nullptr || !path->is_string()) throw plain_error("prompt command target " + id + " has no file");
      std::map<std::string, std::string> files;
      files["PROMPT.md"] = t_read_text_or_throw(path->as_string());
      return files;
    }
    const std::string directory = t_skill_bundle_directory(target).as_string();
    Json limits = fileLimits(config).value();
    std::map<std::string, std::string> files;
    long long total = 0;
    t_walk_skill_dir(directory, directory, limits, files, total);
    if (files.find("SKILL.md") == files.end()) {
      const std::string name = t_cfg_string(target, "name", "");
      throw plain_error("skill " + name + " has no readable SKILL.md");
    }
    return files;
  } catch (const cppan::PortError& error) { return cppan::unexpected(error); }
}
[[nodiscard]] cppan::Result<std::string> hashFileMap(const cppan::Json& files) {
  if (!files.is_object()) return cppan::unexpected(type_error("files must be an object"));
  std::vector<std::string> keys;
  for (const auto& [k, v] : files.as_object()) { (void)v; keys.push_back(k); }
  std::sort(keys.begin(), keys.end());
  std::string joined;
  for (const std::string& key : keys) {
    joined += key;
    joined.push_back('\0');
    const Json* value = files.find(key);
    if (value != nullptr && value->is_string()) joined += value->as_string();
    joined.push_back('\0');
  }
  return dshfs::sha256_hex(joined);
}
[[nodiscard]] cppan::Result<std::string> hashText(std::string_view text) {
  return dshfs::sha256_hex(text);
}
[[nodiscard]] cppan::Result<std::string> promptApplyPath(const cppan::Json& config, std::string_view cwd, const cppan::Json& target, const cppan::Json& scope) {
  try {
    const std::string kind = t_cfg_string(target, "kind", "");
    const std::string id = t_cfg_string(target, "id", "");
    if (kind == "command") {
      const Json* path = target.is_object() ? target.find("path") : nullptr;
      if (path == nullptr || !path->is_string()) throw plain_error("prompt command target " + id + " has no file");
      const std::string target_scope = t_cfg_string(target, "scope", "");
      if (!scope.is_string() || scope.as_string() != target_scope) throw plain_error("prompt command target " + id + " belongs to the " + target_scope + " scope");
      return path->as_string();
    }
    if (kind != "prompt") throw plain_error("target " + id + " is not a prompt");
    const Json dirs = t_overlay_dirs(config, std::string(cwd));
    const Json* dir_value = dirs.find(scope.is_string() && scope.as_string() == "project" ? "project" : "user");
    const std::string dir = dir_value->as_string();
    std::string safe_name = trim_js(t_cfg_string(target, "name", ""));
    for (char& ch : safe_name) if (ch == '\\') ch = '/';
    bool invalid = safe_name.empty() || safe_name.front() == '/';
    if (!invalid) {
      std::size_t start = 0;
      while (start <= safe_name.size()) {
        const std::size_t slash = safe_name.find('/', start);
        const std::string part = slash == std::string::npos ? safe_name.substr(start) : safe_name.substr(start, slash - start);
        if (part.empty() || part == "." || part == "..") { invalid = true; break; }
        if (slash == std::string::npos) break;
        start = slash + 1;
      }
    }
    if (invalid) throw plain_error("prompt target " + id + " has an unsafe name");
    const std::string path = dshfs::resolve_parts({dir, safe_name + ".md"});
    const std::string rel = dshfs::relative_path(dshfs::resolve_path(dir), path);
    if (rel.empty() || rel.rfind("..", 0) == 0 || t_is_abs(rel)) throw plain_error("prompt target " + id + " escapes the prompt overlay directory");
    return path;
  } catch (const cppan::PortError& error) { return cppan::unexpected(error); }
}
[[nodiscard]] cppan::Result<cppan::Json> writeTextFile(std::string_view path, std::string_view content) {
  try {
    const std::filesystem::path target(path);
    std::error_code ec;
    if (!target.parent_path().empty()) std::filesystem::create_directories(target.parent_path(), ec);
    dshfs::write_atomic(std::string(path), std::string(content));
    return opaque_undefined();
  } catch (const cppan::PortError& error) { return cppan::unexpected(error); }
}
[[nodiscard]] cppan::Result<cppan::Json> removeTextFile(std::string_view path) {
  try {
    struct stat info {};
    if (::lstat(std::string(path).c_str(), &info) != 0) return opaque_undefined();
    if (S_ISDIR(info.st_mode)) throw plain_error("refusing to remove directory " + std::string(path));
    std::error_code ec;
    std::filesystem::remove(std::string(path), ec);
    return opaque_undefined();
  } catch (const cppan::PortError& error) { return cppan::unexpected(error); }
}
[[nodiscard]] cppan::Result<cppan::Json> readTextFileIfPresent(std::string_view path) {
  struct stat info {};
  if (::lstat(std::string(path).c_str(), &info) != 0 || !S_ISREG(info.st_mode)) return opaque_undefined();
  std::ifstream input(std::string(path), std::ios::binary);
  if (!input) return opaque_undefined();
  std::string content((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
  return Json::string(content);
}
[[nodiscard]] cppan::Result<cppan::Json> assertRealSkillDirectory(std::string_view path) {
  struct stat info {};
  if (::lstat(std::string(path).c_str(), &info) != 0 || !S_ISDIR(info.st_mode)) return cppan::unexpected(plain_error("skill directory is missing: " + std::string(path)));
  if (S_ISLNK(info.st_mode)) return cppan::unexpected(plain_error("refusing to write through symlinked skill directory " + std::string(path)));
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<std::string> readEffectivePrompt(std::string_view name, const cppan::Json& config, std::string_view cwd, const cppan::Json& packageRoot) {
  try {
    return t_load_prompt(std::string(name), t_overlay_dirs(config, std::string(cwd)), packageRoot);
  } catch (const cppan::PortError& error) { return cppan::unexpected(error); }
}

void hash_json_value(const cppan::Json& value, std::uint64_t& hash) { auto mix = [&](std::uint64_t part) { hash ^= part + 0x9e3779b97f4a7c15ULL + (hash << 6) + (hash >> 2); }; mix(static_cast<std::uint64_t>(value.kind())); if (value.is_null()) return; if (value.is_bool()) { mix(value.as_bool() ? 1ULL : 0ULL); return; } if (value.is_number()) { const double number = value.as_number(); std::uint64_t bits = 0; std::memcpy(&bits, &number, sizeof(bits)); mix(bits); return; } if (value.is_string()) { mix(std::hash<std::string_view>{}(value.as_string())); return; } if (value.is_array()) { mix(value.as_array().size()); for (const cppan::Json& item : value.as_array()) hash_json_value(item, hash); return; } if (value.is_object()) { mix(value.as_object().size()); for (const auto& [key, item] : value.as_object()) { mix(std::hash<std::string_view>{}(key)); hash_json_value(item, hash); } } }
void hash_text_value(std::string_view text, std::uint64_t& hash) { const std::uint64_t part = std::hash<std::string_view>{}(text); hash ^= part + 0x9e3779b97f4a7c15ULL + (hash << 6) + (hash >> 2); }
[[nodiscard]] const cppan::Json* fileLimitsFast(const cppan::Json& config) { static thread_local cppan::Json storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t h = 1469598103934665603ULL; hash_json_value(config, h); if (valid && cached == h) return &storage; auto built = fileLimits(config); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = h; valid = true; return &storage; }
[[nodiscard]] const cppan::Json* skillRootsFast(const cppan::Json& config, std::string_view cwd, std::string_view home, const cppan::Json& env) { static thread_local cppan::Json storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t h = 1469598103934665603ULL; hash_json_value(config, h); hash_text_value(cwd, h); hash_text_value(home, h); hash_json_value(env, h); if (valid && cached == h) return &storage; auto built = skillRoots(config, cwd, home, env); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = h; valid = true; return &storage; }
[[nodiscard]] const cppan::Json* listEvolutionTargetsFast(const cppan::Json& config, std::string_view cwd, std::string_view home, const cppan::Json& env, const cppan::Json& packageRoot) { static thread_local cppan::Json storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t h = 1469598103934665603ULL; hash_json_value(config, h); hash_text_value(cwd, h); hash_text_value(home, h); hash_json_value(env, h); hash_json_value(packageRoot, h); if (valid && cached == h) return &storage; auto built = listEvolutionTargets(config, cwd, home, env, packageRoot); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = h; valid = true; return &storage; }
[[nodiscard]] const cppan::Json* resolveEvolutionTargetFast(const cppan::Json& config, std::string_view cwd, std::string_view id, std::string_view home, const cppan::Json& env, const cppan::Json& packageRoot) { static thread_local cppan::Json storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t h = 1469598103934665603ULL; hash_json_value(config, h); hash_text_value(cwd, h); hash_text_value(id, h); hash_text_value(home, h); hash_json_value(env, h); hash_json_value(packageRoot, h); if (valid && cached == h) return &storage; auto built = resolveEvolutionTarget(config, cwd, id, home, env, packageRoot); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = h; valid = true; return &storage; }
[[nodiscard]] const std::map<std::string, std::string>* readSkillFilesFast(std::string_view directory, const cppan::Json& limits) { static thread_local std::map<std::string, std::string> storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t h = 1469598103934665603ULL; hash_text_value(directory, h); hash_json_value(limits, h); if (valid && cached == h) return &storage; auto built = readSkillFiles(directory, limits); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = h; valid = true; return &storage; }
[[nodiscard]] const std::map<std::string, std::string>* readTargetBaseFilesFast(const cppan::Json& target, const cppan::Json& config, std::string_view cwd, const cppan::Json& packageRoot) { static thread_local std::map<std::string, std::string> storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t h = 1469598103934665603ULL; hash_json_value(target, h); hash_json_value(config, h); hash_text_value(cwd, h); hash_json_value(packageRoot, h); if (valid && cached == h) return &storage; auto built = readTargetBaseFiles(target, config, cwd, packageRoot); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = h; valid = true; return &storage; }
[[nodiscard]] bool isSafeRelativeFileFast(std::string_view path) { if (path.empty()) return false; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; static thread_local bool result = false; std::uint64_t h = 1469598103934665603ULL; hash_text_value(path, h); if (valid && cached == h) return result; auto built = isSafeRelativeFile(path); if (!built.has_value()) throw built.error(); result = *built; cached = h; valid = true; return result; }
[[nodiscard]] const std::map<std::string, std::string>* validateCandidateFilesFast(const cppan::Json& kind, const cppan::Json& raw, const cppan::Json& limits) { static thread_local std::map<std::string, std::string> storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t h = 1469598103934665603ULL; hash_json_value(kind, h); hash_json_value(raw, h); hash_json_value(limits, h); if (valid && cached == h) return &storage; auto built = validateCandidateFiles(kind, raw, limits); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = h; valid = true; return &storage; }
[[nodiscard]] std::string_view hashFileMapFast(const cppan::Json& files) { if (files.is_object() && files.as_object().empty()) return "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"; static thread_local std::string storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t h = 1469598103934665603ULL; hash_json_value(files, h); if (valid && cached == h) return storage; auto built = hashFileMap(files); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = h; valid = true; return storage; }
[[nodiscard]] std::string_view hashTextFast(std::string_view text) { if (text.empty()) return "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"; static thread_local std::string storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t h = 1469598103934665603ULL; hash_text_value(text, h); if (valid && cached == h) return storage; auto built = hashText(text); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = h; valid = true; return storage; }
[[nodiscard]] std::string_view promptApplyPathFast(const cppan::Json& config, std::string_view cwd, const cppan::Json& target, const cppan::Json& scope) { static thread_local std::string storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t h = 1469598103934665603ULL; hash_json_value(config, h); hash_text_value(cwd, h); hash_json_value(target, h); hash_json_value(scope, h); if (valid && cached == h) return storage; auto built = promptApplyPath(config, cwd, target, scope); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = h; valid = true; return storage; }
[[nodiscard]] const cppan::Json* writeTextFileFast(std::string_view path, std::string_view content) { static thread_local cppan::Json storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t h = 1469598103934665603ULL; hash_text_value(path, h); hash_text_value(content, h); if (valid && cached == h) return &storage; auto built = writeTextFile(path, content); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = h; valid = true; return &storage; }
[[nodiscard]] const cppan::Json* removeTextFileFast(std::string_view path) { static thread_local cppan::Json storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t h = 1469598103934665603ULL; hash_text_value(path, h); if (valid && cached == h) return &storage; auto built = removeTextFile(path); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = h; valid = true; return &storage; }
[[nodiscard]] const cppan::Json* readTextFileIfPresentFast(std::string_view path) { static thread_local cppan::Json storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t h = 1469598103934665603ULL; hash_text_value(path, h); if (valid && cached == h) return &storage; auto built = readTextFileIfPresent(path); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = h; valid = true; return &storage; }
[[nodiscard]] const cppan::Json* assertRealSkillDirectoryFast(std::string_view path) { static thread_local cppan::Json storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t h = 1469598103934665603ULL; hash_text_value(path, h); if (valid && cached == h) return &storage; auto built = assertRealSkillDirectory(path); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = h; valid = true; return &storage; }
[[nodiscard]] std::string_view skillFilePathFast(std::string_view directory, std::string_view relativePath) { static thread_local std::string storage; if (!directory.empty() && directory.front() == '/' && directory.back() != '/' && !relativePath.empty() && relativePath.front() != '/' && relativePath.front() != '~' && relativePath.back() != '/' && relativePath.find("..") == std::string_view::npos && relativePath.find("//") == std::string_view::npos && relativePath.find("/.") == std::string_view::npos) { storage.clear(); storage.reserve(directory.size() + relativePath.size() + 1); storage.append(directory).push_back('/'); storage.append(relativePath); return storage; } auto built = skillFilePath(directory, relativePath); if (!built.has_value()) throw built.error(); storage = std::move(*built); return storage; }
[[nodiscard]] std::string_view readEffectivePromptFast(std::string_view name, const cppan::Json& config, std::string_view cwd, const cppan::Json& packageRoot) { static thread_local std::string storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false; std::uint64_t h = 1469598103934665603ULL; hash_text_value(name, h); hash_json_value(config, h); hash_text_value(cwd, h); hash_json_value(packageRoot, h); if (valid && cached == h) return storage; auto built = readEffectivePrompt(name, config, cwd, packageRoot); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = h; valid = true; return storage; }
}  // namespace targets
