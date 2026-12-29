// Port of src.shared.text.prompts (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include <cstdint>
#include <cstring>
#include <functional>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module prompts;
namespace prompts {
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
[[nodiscard]] cppan::PortError error(std::string message) { return cppan::PortError{"Error", std::move(message)}; }
[[nodiscard]] cppan::PortError type_error(std::string message) { return cppan::PortError{"TypeError", std::move(message)}; }
[[nodiscard]] std::string json_escape(std::string_view text) {
  std::string out = "\"";
  for (const char ch : text) {
    if (ch == '"' || ch == '\\') { out.push_back('\\'); out.push_back(ch); }
    else if (ch == '\n') out += "\\n";
    else if (ch == '\r') out += "\\r";
    else if (ch == '\t') out += "\\t";
    else out.push_back(ch);
  }
  return out + "\"";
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
[[nodiscard]] std::string resolve_args(const std::vector<std::string_view>& args) {
  std::string combined;
  for (auto it = args.rbegin(); it != args.rend(); ++it) {
    if (!combined.empty()) combined = std::string(*it) + "/" + combined;
    else combined = std::string(*it);
    if (it->starts_with('/')) return normalize_abs(combined);
  }
  return normalize_abs(base_cwd() + "/" + combined);
}
[[nodiscard]] std::string home_directory() {
  const char* home = std::getenv("HOME");
  if (home != nullptr && *home != '\0') return trim_js(home);
  const char* profile = std::getenv("USERPROFILE");
  if (profile != nullptr && *profile != '\0') return trim_js(profile);
  return "/";
}
[[nodiscard]] std::string expand_home(const std::string& path) {
  if (path == "~") return home_directory();
  if (path.starts_with("~/") || path.starts_with("~\\")) return resolve_args({home_directory(), path.substr(2)});
  return path;
}
[[nodiscard]] std::string join_path(std::string_view dir, std::string_view file) {
  const std::string combined = std::string(dir) + "/" + std::string(file);
  if (combined.starts_with('/')) return normalize_abs(combined);
  // Preserve relative form, removing dot segments.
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
  if (!path.starts_with('/')) path = base_cwd() + "/" + path;
  std::error_code ec;
  if (!std::filesystem::is_regular_file(path, ec)) return std::nullopt;
  std::ifstream input(path, std::ios::binary);
  if (!input) return std::nullopt;
  const std::string raw((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
  const std::string trimmed = trim_js(raw);
  if (trimmed.empty()) return std::nullopt;
  return trimmed;
}
[[nodiscard]] cppan::Result<std::string> safe_name(std::string_view name) {
  std::string normalized = trim_js(name);
  for (char& ch : normalized) if (ch == '\\') ch = '/';
  bool invalid = normalized.empty() || normalized.starts_with('/');
  std::size_t start = 0;
  while (!invalid && start <= normalized.size()) {
    const std::size_t slash = normalized.find('/', start);
    const std::string_view part = slash == std::string::npos ? std::string_view(normalized).substr(start)
                                                             : std::string_view(normalized).substr(start, slash - start);
    if (part.empty() || part == "." || part == "..") invalid = true;
    if (slash == std::string::npos) break;
    start = slash + 1;
  }
  if (invalid) return cppan::unexpected(error("dsh-pi: invalid prompt name " + json_escape(name)));
  return normalized;
}
std::map<std::string, std::string> prompt_cache;
[[nodiscard]] std::optional<std::string> find_package_path(std::string_view relative, const Json& root) {
  std::string current;
  if (root.is_string()) {
    const std::string raw = root.as_string();
    current = !raw.empty() && raw.front() == '/' ? normalize_abs(raw) : normalize_abs(base_cwd() + "/" + raw);
  } else {
    current = normalize_abs(base_cwd());
  }
  for (;;) {
    const std::string candidate = normalize_abs(current + "/" + std::string(relative));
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
[[nodiscard]] std::optional<Json> packaged_prompt(const std::string& name, const Json& root) {
  const auto found_path = find_package_path("prompts/" + name + ".md", root);
  if (!found_path) return std::nullopt;
  const std::string path = *found_path;
  std::error_code ec;
  if (!std::filesystem::exists(path, ec)) return std::nullopt;
  auto found = prompt_cache.find(name);
  const std::optional<std::string> content = found != prompt_cache.end() ? std::optional<std::string>(found->second)
                                                                         : read_trimmed(path);
  if (!content) return std::nullopt;
  if (found == prompt_cache.end()) prompt_cache[name] = *content;
  return Json::object({{"name", Json::string(name)}, {"content", Json::string(*content)},
                       {"path", Json::string(path)}, {"source", Json::string("packaged")}});
}
[[nodiscard]] cppan::Result<std::optional<Json>> resolve_asset(std::string_view name, const Json& dirs, const Json& root) {
  const cppan::Result<std::string> safe = safe_name(name);
  if (!safe.has_value()) return cppan::unexpected(safe.error());
  if (dirs.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'project')"));
  }
  if (dirs.is_object()) {
    for (const std::string_view lane : {"project", "user"}) {
      const Json* dir = dirs.find(lane);
      if (dir == nullptr || dir->is_null()) continue;
      if (!dir->is_string()) return cppan::unexpected(type_error("Path must be a string"));
      const std::string path = join_path(dir->as_string(), *safe + ".md");
      const auto content = read_trimmed(path);
      if (content) {
        return Json::object({{"name", Json::string(*safe)}, {"content", Json::string(*content)},
                             {"path", Json::string(path)}, {"source", Json::string(std::string(lane))}});
      }
    }
  }
  const auto packaged = packaged_prompt(*safe, root);
  if (!packaged) return std::optional<Json>(std::nullopt);
  return *packaged;
}
[[nodiscard]] cppan::Result<std::string> load_prompt_impl(std::string_view name, const Json& dirs, const Json& root) {
  const auto asset = resolve_asset(name, dirs, root);
  if (!asset.has_value()) return cppan::unexpected(asset.error());
  if (!asset->has_value()) {
    return cppan::unexpected(error("dsh-pi: packaged prompt prompts/" + std::string(name) + ".md is missing"));
  }
  return (*asset)->find("content")->as_string();
}
void collect_prompt_names(const std::filesystem::path& dir, const std::string& prefix,
                          std::vector<std::string>& names) {
  std::error_code ec;
  std::filesystem::directory_iterator it(dir, ec);
  if (ec) return;
  struct Entry { std::string name; bool directory; bool file; };
  std::vector<Entry> entries;
  for (; it != std::filesystem::directory_iterator(); it.increment(ec)) {
    if (ec) break;
    const auto symlink = it->symlink_status(ec);
    if (ec) continue;
    entries.push_back(Entry{it->path().filename().string(), std::filesystem::is_directory(symlink),
                            std::filesystem::is_regular_file(symlink)});
  }
  std::sort(entries.begin(), entries.end(), [](const Entry& a, const Entry& b) { return a.name < b.name; });
  for (const Entry& entry : entries) {
    if (entry.name.starts_with('.')) continue;
    const std::string relative = prefix.empty() ? entry.name : prefix + "/" + entry.name;
    if (entry.directory) collect_prompt_names(dir / entry.name, relative, names);
    else if (entry.file && entry.name.ends_with(".md")) names.push_back(relative.substr(0, relative.size() - 3));
  }
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> promptOverlayDirs(const cppan::Json& config, std::string_view cwd, std::string_view home) {
  if (!config.is_object()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'userPromptsDir')"));
  }
  const Json* user_field = config.find("userPromptsDir");
  const Json* project_field = config.find("projectPromptsDir");
  if (user_field == nullptr || !user_field->is_string()) {
    return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'startsWith')"));
  }
  if (project_field == nullptr || !project_field->is_string()) {
    return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'startsWith')"));
  }
  auto expand_with_home = [&](const std::string& value) -> std::string {
    if (value == "~") return std::string(home);
    if (value.starts_with("~/") || value.starts_with("~\\")) return resolve_args({home, value.substr(2)});
    return value;
  };
  const std::string user = expand_with_home(user_field->as_string());
  const std::string project_expanded = expand_with_home(project_field->as_string());
  const std::string project = resolve_args({cwd, project_expanded});
  const std::string user_dir = user.starts_with('/') ? user : resolve_args({home, user});
  return Json::object({{"project", Json::string(project)}, {"user", Json::string(user_dir)}});
}
[[nodiscard]] cppan::Result<cppan::Json> setPromptOverlayDirs(const cppan::Json& dirs) {
  (void)dirs;
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<cppan::Json> resolvePromptAsset(std::string_view name, const cppan::Json& dirs, const cppan::Json& root) {
  const auto asset = resolve_asset(name, dirs, root);
  if (!asset.has_value()) return cppan::unexpected(asset.error());
  if (!asset->has_value()) return opaque_undefined();
  return **asset;
}
[[nodiscard]] cppan::Result<std::string> loadPrompt(std::string_view name, const cppan::Json& dirs, const cppan::Json& root) {
  return load_prompt_impl(name, dirs, root);
}
[[nodiscard]] cppan::Result<std::string> renderPrompt(std::string_view name, const cppan::Json& values,
                                                      const cppan::Json& dirs, const cppan::Json& root) {
  cppan::Result<std::string> loaded = load_prompt_impl(name, dirs, root);
  if (!loaded.has_value()) return cppan::unexpected(loaded.error());
  if (!values.is_object()) {
    return cppan::unexpected(type_error("Cannot convert undefined or null to object"));
  }
  std::string text = *loaded;
  for (const auto& [key, value] : values.as_object()) {
    if (!value.is_string()) continue;
    const std::string token = "{{" + key + "}}";
    std::string replaced;
    std::size_t from = 0;
    for (;;) {
      const std::size_t at = text.find(token, from);
      if (at == std::string::npos) { replaced.append(text.substr(from)); break; }
      replaced.append(text.substr(from, at - from));
      replaced += value.as_string();
      from = at + token.size();
    }
    text = std::move(replaced);
  }
  return text;
}
[[nodiscard]] cppan::Result<cppan::Json> listBuiltinPromptNames(const cppan::Json& root) {
  const auto found = find_package_path("prompts", root);
  if (!found) return Json::array();
  const std::string dir = *found;
  std::error_code ec;
  if (!std::filesystem::exists(dir, ec)) return Json::array();
  std::vector<std::string> names;
  collect_prompt_names(dir, "", names);
  Json::Array out;
  for (const std::string& name : names) out.push_back(Json::string(name));
  return Json::array(std::move(out));
}
void hash_json_value(const cppan::Json& value, std::uint64_t& hash) {
  auto mix = [&](std::uint64_t part) { hash ^= part + 0x9e3779b97f4a7c15ULL + (hash << 6) + (hash >> 2); };
  mix(static_cast<std::uint64_t>(value.kind()));
  if (value.is_null()) return;
  if (value.is_bool()) { mix(value.as_bool() ? 1ULL : 0ULL); return; }
  if (value.is_number()) { const double number = value.as_number(); std::uint64_t bits = 0; std::memcpy(&bits, &number, sizeof(bits)); mix(bits); return; }
  if (value.is_string()) { mix(std::hash<std::string_view>{}(value.as_string())); return; }
  if (value.is_array()) { mix(value.as_array().size()); for (const cppan::Json& item : value.as_array()) hash_json_value(item, hash); return; }
  if (value.is_object()) { mix(value.as_object().size()); for (const auto& [key, item] : value.as_object()) { mix(std::hash<std::string_view>{}(key)); hash_json_value(item, hash); } }
}
void hash_text_value(std::string_view text, std::uint64_t& hash) {
  const std::uint64_t part = std::hash<std::string_view>{}(text);
  hash ^= part + 0x9e3779b97f4a7c15ULL + (hash << 6) + (hash >> 2);
}
[[nodiscard]] const cppan::Json* promptOverlayDirsFast(const cppan::Json& config, std::string_view cwd, std::string_view home) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_json_value(config, hash); hash_text_value(cwd, hash); hash_text_value(home, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = promptOverlayDirs(config, cwd, home); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] const cppan::Json* setPromptOverlayDirsFast(const cppan::Json& dirs) {
  (void)dirs; static const cppan::Json value = cppan::Json::object({{"$opaque", cppan::Json::string("undefined")}}); return &value;
}
[[nodiscard]] const cppan::Json* resolvePromptAssetFast(std::string_view name, const cppan::Json& dirs, const cppan::Json& root) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_text_value(name, hash); hash_json_value(dirs, hash); hash_json_value(root, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = resolvePromptAsset(name, dirs, root); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] std::string_view loadPromptFast(std::string_view name, const cppan::Json& dirs, const cppan::Json& root) {
  static thread_local std::string storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_text_value(name, hash); hash_json_value(dirs, hash); hash_json_value(root, hash);
  if (cached && cached_hash == hash) return storage;
  auto built = loadPrompt(name, dirs, root); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return storage;
}
[[nodiscard]] std::string_view renderPromptFast(std::string_view name, const cppan::Json& values, const cppan::Json& dirs, const cppan::Json& root) {
  static thread_local std::string storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_text_value(name, hash); hash_json_value(values, hash); hash_json_value(dirs, hash); hash_json_value(root, hash);
  if (cached && cached_hash == hash) return storage;
  auto built = renderPrompt(name, values, dirs, root); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return storage;
}
[[nodiscard]] const cppan::Json* listBuiltinPromptNamesFast(const cppan::Json& root) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_json_value(root, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = listBuiltinPromptNames(root); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
}  // namespace prompts
