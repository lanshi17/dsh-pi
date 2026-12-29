// Port of src.terminal.chat.git.worktree (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <optional>
#include <pwd.h>
#include <string>
#include <string_view>
#include <unistd.h>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module worktree;
namespace worktree {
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
  index += length; return cp;
}
[[nodiscard]] std::string trim_ws(std::string_view text) {
  std::size_t start = 0;
  while (start < text.size()) {
    std::size_t next = start;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    start = next;
  }
  std::size_t cursor = start, end = start;
  while (cursor < text.size()) {
    std::size_t next = cursor;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { end = text.size(); break; }
    if (!is_ws(*cp)) end = next;
    cursor = next;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] const Json* field(const Json* value, std::string_view name) {
  return value != nullptr && value->is_object() ? value->find(name) : nullptr;
}
[[nodiscard]] std::string text_of(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_integer()) return std::to_string(value->as_int());
  return "[object Object]";
}
[[nodiscard]] bool truthy(const Json* value) {
  if (value == nullptr) return false;
  switch (value->kind()) {
    case Json::Kind::Null: return false;
    case Json::Kind::Bool: return value->as_bool();
    case Json::Kind::Int: return value->as_int() != 0;
    case Json::Kind::Real: return value->as_real() != 0.0;
    case Json::Kind::String: return !value->as_string().empty();
    case Json::Kind::Array:
    case Json::Kind::Object: return true;
  }
  return false;
}
[[nodiscard]] Json undefined_marker() {
  Json::Object object;
  object.emplace_back("$opaque", Json::string("undefined"));
  return Json::object(std::move(object));
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] std::string_view basename_posix(std::string_view path) {
  while (!path.empty() && path.back() == '/') path.remove_suffix(1);
  const std::size_t slash = path.rfind('/');
  if (slash == std::string_view::npos) return path;
  return path.substr(slash + 1);
}
[[nodiscard]] std::string sanitize_name(std::string_view value) {
  std::string out;
  std::size_t index = 0;
  while (index < value.size()) {
    const auto cp = decode_utf8(value, index);
    if (cp.has_value() && ((*cp >= 'A' && *cp <= 'Z') || (*cp >= 'a' && *cp <= 'z') || (*cp >= '0' && *cp <= '9') ||
                           *cp == '.' || *cp == '_' || *cp == '-')) {
      out.push_back(static_cast<char>(*cp));
    } else {
      if (!cp.has_value()) ++index;
      out.push_back('-');
    }
  }
  return out;
}
[[nodiscard]] std::string join_path(const std::vector<std::string_view>& parts) {
  std::string joined;
  for (const std::string_view part : parts) {
    if (part.empty()) continue;
    if (!joined.empty() && joined.back() != '/') joined.push_back('/');
    joined.append(part);
  }
  if (joined.empty()) return ".";
  const bool absolute = joined.front() == '/';
  std::vector<std::string> segments;
  std::size_t start = 0;
  while (start <= joined.size()) {
    const std::size_t slash = joined.find('/', start);
    const std::string_view segment = slash == std::string::npos ? std::string_view(joined).substr(start)
                                                                : std::string_view(joined).substr(start, slash - start);
    if (!segment.empty() && segment != ".") {
      if (segment == "..") {
        if (!segments.empty() && segments.back() != "..") segments.pop_back();
        else if (!absolute) segments.emplace_back("..");
      } else {
        segments.emplace_back(segment);
      }
    }
    if (slash == std::string::npos) break;
    start = slash + 1;
  }
  std::string out = absolute ? "/" : "";
  for (std::size_t index = 0; index < segments.size(); ++index) {
    if (index > 0) out.push_back('/');
    out += segments[index];
  }
  if (out.empty()) return ".";
  return out;
}
[[nodiscard]] std::string home_directory() {
  const auto env_text = [](const char* name) -> std::optional<std::string> {
    const char* raw = std::getenv(name);
    if (raw == nullptr) return std::nullopt;
    std::string trimmed = trim_ws(raw);
    if (trimmed.empty()) return std::nullopt;
    return trimmed;
  };
  if (const auto home = env_text("HOME"); home.has_value()) return *home;
  if (const auto profile = env_text("USERPROFILE"); profile.has_value()) return *profile;
  if (const struct passwd* entry = ::getpwuid(::getuid());
      entry != nullptr && entry->pw_dir != nullptr) return std::string(entry->pw_dir);
  return std::string{};
}
struct Partition {
  std::string path;
  std::string head;
  std::optional<std::string> branch;
  bool detached = false;
  bool locked = false;
};
[[nodiscard]] std::vector<Partition> parse_partitions(std::string_view stdout) {
  std::vector<Partition> entries;
  std::size_t record_start = 0;
  std::size_t index = 0;
  const auto process_record = [&](std::string_view record) {
    Partition entry;
    bool has_path = false;
    std::size_t start = 0;
    while (start <= record.size()) {
      const std::size_t newline = record.find('\n', start);
      const std::string_view line = newline == std::string_view::npos ? record.substr(start)
                                                                      : record.substr(start, newline - start);
      if (line.starts_with("worktree ")) {
        entry.path = trim_ws(line.substr(9));
        has_path = true;
      } else if (line.starts_with("HEAD ")) {
        entry.head = trim_ws(line.substr(5));
      } else if (line.starts_with("branch refs/heads/")) {
        entry.branch = trim_ws(line.substr(18));
      } else if (line == "detached") {
        entry.detached = true;
      } else if (line == "locked" || line.starts_with("locked ")) {
        entry.locked = true;
      }
      if (newline == std::string_view::npos) break;
      start = newline + 1;
    }
    if (!has_path || entry.path.empty()) return;
    entries.push_back(std::move(entry));
  };
  while (index < stdout.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(stdout, next);
    if (!cp.has_value() || !is_ws(*cp)) { ++index; continue; }
    const std::size_t run_start = index;
    std::size_t newline_count = 0;
    std::size_t first_newline = std::string_view::npos;
    std::size_t last_newline_end = std::string_view::npos;
    while (index < stdout.size()) {
      std::size_t step = index;
      const auto current = decode_utf8(stdout, step);
      if (!current.has_value() || !is_ws(*current)) break;
      if (*current == '\n') {
        if (newline_count == 0) first_newline = index;
        ++newline_count;
        last_newline_end = step;
      }
      index = step;
    }
    if (newline_count >= 2) {
      process_record(stdout.substr(record_start, first_newline - record_start));
      record_start = last_newline_end;
      index = last_newline_end;
    }
    (void)run_start;
  }
  process_record(stdout.substr(record_start));
  return entries;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> defaultWorktreeBranch(const cppan::Json& now) {
  if (now.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'getFullYear')"));
  }
  return cppan::unexpected(type_error("now.getFullYear is not a function"));
}
[[nodiscard]] cppan::Result<bool> isValidWorktreeBranch(std::string_view branch) {
  if (branch.empty() || branch.size() > 200) return false;
  if (branch.front() == '-' || branch.front() == '/' || branch.back() == '/') return false;
  if (branch.find("..") != std::string_view::npos || branch.ends_with(".lock")) return false;
  std::size_t index = 0;
  while (index < branch.size()) {
    const auto cp = decode_utf8(branch, index);
    if (!cp.has_value()) { ++index; continue; }
    if (is_ws(*cp) || *cp <= 0x1F) return false;
    switch (*cp) {
      case '~': case '^': case ':': case '?': case '*': case '[': case '\\': return false;
      default: break;
    }
  }
  return true;
}
[[nodiscard]] cppan::Result<cppan::Json> parseWorktreeList(std::string_view stdout) {
  Json::Array entries;
  for (const Partition& entry : parse_partitions(stdout)) {
    Json::Object object;
    object.emplace_back("path", Json::string(entry.path));
    object.emplace_back("head", Json::string(entry.head));
    if (entry.branch.has_value()) object.emplace_back("branch", Json::string(*entry.branch));
    object.emplace_back("detached", Json::boolean(entry.detached));
    object.emplace_back("locked", Json::boolean(entry.locked));
    entries.push_back(Json::object(std::move(object)));
  }
  return Json::array(std::move(entries));
}
[[nodiscard]] cppan::Result<std::string> worktreePathFor(std::string_view home,
                                                          std::string_view repoRoot,
                                                          std::string_view branch) {
  const std::string leaf = sanitize_name(basename_posix(repoRoot)) + "-" + sanitize_name(branch);
  return join_path({home, ".dsh-pi", "worktrees", leaf});
}
[[nodiscard]] cppan::Result<cppan::Json> worktreeRows(const cppan::Json& entries,
                                                       std::string_view currentPath) {
  if (!entries.is_array()) return cppan::unexpected(type_error("entries.map is not a function"));
  Json::Array rows;
  for (const Json& entry : entries.as_array()) {
    if (entry.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'path')"));
    const std::string path = text_of(field(&entry, "path"));
    const bool current = path == currentPath;
    const Json* branch = field(&entry, "branch");
    std::optional<std::string> label;
    if (branch != nullptr && !branch->is_null()) label = text_of(branch);
    if (!label.has_value()) label = truthy(field(&entry, "detached")) ? "detached HEAD" : "unknown";
    std::string text = std::string(current ? "●" : " ") + " " + path + " · " + *label;
    if (truthy(field(&entry, "locked"))) text += " · locked";
    Json::Object object;
    object.emplace_back("text", Json::string(std::move(text)));
    object.emplace_back("tone", Json::string(current ? "accent" : "dim"));
    object.emplace_back("selectable", Json::boolean(!current));
    rows.push_back(Json::object(std::move(object)));
  }
  return Json::array(std::move(rows));
}
[[nodiscard]] cppan::Result<cppan::Json> resolveWorktreeTarget(const cppan::Json& entries,
                                                               std::string_view target) {
  if (!entries.is_array()) return cppan::unexpected(type_error("entries.find is not a function"));
  const std::string trimmed = trim_ws(target);
  if (trimmed.empty()) return undefined_marker();
  const auto& items = entries.as_array();
  for (const Json& entry : items) {
    if (text_of(field(&entry, "path")) == trimmed) return entry;
  }
  for (const Json& entry : items) {
    const Json* branch = field(&entry, "branch");
    if (branch != nullptr && branch->is_string() && branch->as_string() == trimmed) return entry;
  }
  for (const Json& entry : items) {
    const Json* path = field(&entry, "path");
    if (path != nullptr && path->is_string() && basename_posix(path->as_string()) == trimmed) return entry;
  }
  return undefined_marker();
}
[[nodiscard]] cppan::Result<std::string> worktreesHome(std::string_view home) { return std::string(home); }
}  // namespace worktree
