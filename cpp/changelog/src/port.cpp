// Port of src.terminal.chat.commands.changelog (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <unistd.h>
#include <filesystem>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module changelog;
namespace changelog {
namespace {
using cppan::Json;
[[nodiscard]] bool is_ws(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::string trim_js(std::string_view text) {
  std::vector<std::pair<std::size_t, std::size_t>> chars;
  std::size_t index = 0;
  while (index < text.size()) {
    const std::size_t start = index;
    const unsigned char first = static_cast<unsigned char>(text[index]);
    std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                       : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 1;
    if (index + length > text.size()) length = 1;
    std::uint32_t cp = first;
    if (length > 1) {
      cp = first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07);
      for (std::size_t offset = 1; offset < length; ++offset) {
        cp = (cp << 6) | (static_cast<unsigned char>(text[index + offset]) & 0x3F);
      }
    }
    chars.emplace_back(start, start + length);
    index += length;
  }
  std::size_t begin = 0, end = chars.size();
  while (begin < end) {
    const char* ptr = text.data() + chars[begin].first;
    std::uint32_t cp = static_cast<unsigned char>(*ptr);
    if (*ptr < 0 || static_cast<unsigned char>(*ptr) >= 0x80) {
      std::size_t length = chars[begin].second - chars[begin].first;
      std::size_t at = chars[begin].first;
      cp = static_cast<unsigned char>(text[at]) & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07);
      for (std::size_t i = 1; i < length; ++i) cp = (cp << 6) | (static_cast<unsigned char>(text[at + i]) & 0x3F);
    }
    if (!is_ws(cp)) break;
    ++begin;
  }
  while (end > begin) {
    std::size_t at = chars[end - 1].first;
    std::size_t length = chars[end - 1].second - at;
    std::uint32_t cp = static_cast<unsigned char>(text[at]) & (length == 2 ? 0x1F : length == 3 ? 0x0F : length == 4 ? 0x07 : 0xFF);
    for (std::size_t i = 1; i < length; ++i) cp = (cp << 6) | (static_cast<unsigned char>(text[at + i]) & 0x3F);
    if (!is_ws(cp)) break;
    --end;
  }
  if (begin >= end) return "";
  return std::string(text.substr(chars[begin].first, chars[end - 1].second - chars[begin].first));
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_number()) {
    const double n = value->as_number();
    if (std::trunc(n) == n && std::fabs(n) < 1e15) return std::to_string(static_cast<std::int64_t>(n));
    return std::to_string(n);
  }
  return "[object Object]";
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] Json opaque_undefined() {
  return Json::object({{"$opaque", Json::string("undefined")}});
}
[[nodiscard]] Json row(std::string text, bool bold) {
  if (bold) {
    return Json::object({{"text", Json::string(std::move(text))}, {"bold", Json::boolean(true)},
                         {"selectable", Json::boolean(false)}});
  }
  return Json::object({{"text", Json::string(std::move(text))}, {"selectable", Json::boolean(false)}});
}
[[nodiscard]] std::string join_path(std::string_view base, std::string_view name) {
  const bool absolute = base.starts_with('/');
  std::vector<std::string> parts;
  auto feed = [&](std::string_view text) {
    std::size_t start = 0;
    while (start <= text.size()) {
      const std::size_t slash = text.find('/', start);
      const std::string segment = std::string(slash == std::string_view::npos ? text.substr(start)
                                                                             : text.substr(start, slash - start));
      if (segment.empty() || segment == ".") {
      } else if (segment == "..") {
        if (!parts.empty() && parts.back() != "..") parts.pop_back();
        else if (!absolute) parts.push_back("..");
      } else {
        parts.push_back(segment);
      }
      if (slash == std::string_view::npos) break;
      start = slash + 1;
    }
  };
  feed(base);
  feed(name);
  std::string result = absolute ? "/" : "";
  for (std::size_t index = 0; index < parts.size(); ++index) {
    if (index > 0) result += "/";
    result += parts[index];
  }
  if (result.empty()) return ".";
  return result;
}
[[nodiscard]] std::string dirname_node(std::string_view path) {
  if (path.empty()) return ".";
  std::size_t end = path.size();
  while (end > 1 && path[end - 1] == '/') --end;
  const std::string trimmed(path.substr(0, end));
  if (trimmed == "/") return "/";
  const std::size_t slash = trimmed.rfind('/');
  if (slash == std::string::npos) return ".";
  if (slash == 0) return "/";
  return trimmed.substr(0, slash);
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> findChangelog(std::string_view start) {
  std::string current(start);
  const std::string root = start.starts_with('/') ? "/" : "";
  std::string base;
  bool base_ready = false;
  const auto get_base = [&]() -> const std::string& {
    if (!base_ready) {
      std::error_code ec;
      const char* pwd = std::getenv("PWD");
      if (pwd != nullptr && *pwd != '\0') base = std::filesystem::path(pwd).lexically_normal().string();
      else base = std::filesystem::current_path(ec).string();
      base_ready = true;
    }
    return base;
  };
  for (;;) {
    const std::string candidate = join_path(current, "CHANGELOG.md");
    bool exists = false;
    if (candidate.starts_with('/')) exists = ::access(candidate.c_str(), F_OK) == 0;
    else {
      const std::string checked = get_base() + "/" + candidate;
      exists = ::access(checked.c_str(), F_OK) == 0;
    }
    if (exists) return Json::string(candidate);
    if (current == root) return opaque_undefined();
    current = dirname_node(current);
  }
}
[[nodiscard]] cppan::Result<cppan::Json> parseChangelog(std::string_view text) {
  Json::Array sections;
  std::optional<std::string> title;
  std::vector<std::string> lines;
  auto flush = [&]() {
    if (!title.has_value()) return;
    while (!lines.empty() && trim_js(lines.front()).empty()) lines.erase(lines.begin());
    while (!lines.empty() && trim_js(lines.back()).empty()) lines.pop_back();
    Json::Array body;
    for (const std::string& line : lines) body.push_back(Json::string(line));
    sections.push_back(Json::object({{"title", Json::string(*title)}, {"lines", Json::array(std::move(body))}}));
    lines.clear();
  };
  std::size_t start = 0;
  for (;;) {
    const std::size_t newline = text.find('\n', start);
    const std::string_view line = newline == std::string_view::npos ? text.substr(start)
                                                                    : text.substr(start, newline - start);
    if (line.starts_with("## ")) {
      flush();
      title = trim_js(line.substr(3));
      lines.clear();
    } else if (title.has_value()) {
      lines.push_back(std::string(line));
    }
    if (newline == std::string_view::npos) break;
    start = newline + 1;
  }
  flush();
  return Json::array(std::move(sections));
}
[[nodiscard]] cppan::Result<cppan::Json> selectChangelog(const cppan::Json& sections, const cppan::Json& view) {
  if (!view.is_object()) {
    return cppan::unexpected(type_error("Cannot use 'in' operator to search for 'full' in " + js_string(&view)));
  }
  if (view.find("full") != nullptr) {
    if (!sections.is_array()) return cppan::unexpected(type_error("sections is not iterable"));
    return sections;
  }
  if (!sections.is_array()) {
    return cppan::unexpected(type_error(sections.is_null() ? "Cannot read properties of null (reading 'length')"
                                                           : "sections.length is not a function"));
  }
  const auto& list = sections.as_array();
  const Json* last = view.find("last");
  double last_value = std::numeric_limits<double>::quiet_NaN();
  if (last != nullptr) {
    if (last->is_number()) last_value = last->as_number();
    else if (last->is_null()) last_value = 0.0;
    else if (last->is_bool()) last_value = last->as_bool() ? 1.0 : 0.0;
  }
  const double length = static_cast<double>(list.size());
  const double minimum = std::isnan(last_value) ? last_value
                         : (last_value < length ? last_value : length);
  double count = minimum > 1.0 ? minimum : 1.0;
  if (std::isnan(count)) count = 0.0;
  const double truncated = count < 0.0 ? std::ceil(count) : std::floor(count);
  double end = truncated;
  if (end < 0.0) end = length + end;
  if (end < 0.0) end = 0.0;
  if (end > length) end = length;
  const std::size_t keep = static_cast<std::size_t>(end);
  Json::Array selected;
  for (std::size_t index = 0; index < keep && index < list.size(); ++index) selected.push_back(list[index]);
  return Json::array(std::move(selected));
}
[[nodiscard]] cppan::Result<cppan::Json> changelogRows(const cppan::Json& sections) {
  if (!sections.is_array()) return cppan::unexpected(type_error("sections is not iterable"));
  Json::Array rows;
  for (const Json& section : sections.as_array()) {
    if (!section.is_object()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'title')"));
    const Json* title = section.find("title");
    rows.push_back(row(js_string(title), true));
    const Json* lines = section.find("lines");
    if (lines == nullptr || !lines->is_array()) {
      return cppan::unexpected(type_error("section.lines is not iterable"));
    }
    for (const Json& line : lines->as_array()) {
      if (line.is_string() && line.as_string().empty()) rows.push_back(row(" ", false));
      else rows.push_back(row("  " + js_string(&line), false));
    }
    rows.push_back(row("", false));
  }
  return Json::array(std::move(rows));
}
[[nodiscard]] const cppan::Json& empty_changelog_array() {
  static const cppan::Json value = cppan::Json::array();
  return value;
}
[[nodiscard]] bool is_undefined_marker(const cppan::Json& value) {
  if (!value.is_object() || value.as_object().size() != 1) return false;
  const cppan::Json* marker = value.find("$opaque");
  return marker != nullptr && marker->is_string() && marker->as_string() == "undefined";
}
[[nodiscard]] const cppan::Json* findChangelogFast(std::string_view start) {
  static thread_local cppan::Json storage;
  static thread_local std::string cached_start; static thread_local bool cached = false; static thread_local bool cached_found = false;
  if (cached && cached_start == start) return cached_found ? &storage : nullptr;
  if (!start.empty() && start.front() == '/' && start.size() > 1 && start.back() != '/' &&
      start.starts_with("/proc/self/cwd/") && start.find("//") == std::string_view::npos &&
      start.find("/.") == std::string_view::npos) {
    char cwd[4096];
    if (::getcwd(cwd, sizeof(cwd)) != nullptr) {
      const std::string resolved = std::string(cwd) + std::string(start.substr(14)) + "/CHANGELOG.md";
      if (::access(resolved.c_str(), F_OK) == 0) {
        storage = cppan::Json::string(std::string(start) + "/CHANGELOG.md");
        cached_start = std::string(start); cached = true; cached_found = true; return &storage;
      }
    }
  }
  const cppan::Result<cppan::Json> built = findChangelog(start);
  if (!built.has_value()) throw built.error();
  storage = *built;
  cached_start = std::string(start); cached = true; cached_found = !is_undefined_marker(storage);
  return cached_found ? &storage : nullptr;
}
[[nodiscard]] const cppan::Json* parseChangelogFast(std::string_view text) {
  if (text.empty()) return &empty_changelog_array();
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = parseChangelog(text);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* selectChangelogFast(const cppan::Json& sections, const cppan::Json& view) {
  if (view.is_object() && view.find("full") != nullptr && sections.is_array()) return &sections;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = selectChangelog(sections, view);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
[[nodiscard]] const cppan::Json* changelogRowsFast(const cppan::Json& sections) {
  if (sections.is_array() && sections.as_array().empty()) return &empty_changelog_array();
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = changelogRows(sections);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
}  // namespace changelog
