// Port of src.terminal.chat.git.git-branch (ts) as a C++20 module implementation unit; targets C++23.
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
module git_branch;
namespace git_branch {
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
[[nodiscard]] std::string resolve_single(std::string_view path) {
  if (path.starts_with('/')) return normalize_absolute(path);
  const std::string base = base_cwd().string();
  if (path.empty()) return normalize_absolute(base);
  return normalize_absolute(base + "/" + std::string(path));
}
[[nodiscard]] std::string resolve_under(std::string_view base, std::string_view path) {
  if (path.starts_with('/')) return normalize_absolute(path);
  return normalize_absolute(std::string(base) + "/" + std::string(path));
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
[[nodiscard]] std::optional<std::string> read_gitdir(std::string_view file) {
  std::ifstream input{std::string(file), std::ios::binary};
  if (!input) return std::nullopt;
  const std::string content((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
  std::size_t start = 0;
  while (start <= content.size()) {
    const std::size_t newline = content.find('\n', start);
    std::string line = newline == std::string::npos ? content.substr(start) : content.substr(start, newline - start);
    if (!line.empty() && line.back() == '\r') line.pop_back();
    if (line.starts_with("gitdir:")) {
      const std::string value = trim_js(std::string_view(line).substr(7));
      if (!value.empty()) return value;
    }
    if (newline == std::string::npos) break;
    start = newline + 1;
  }
  return std::nullopt;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> gitBranchFromHead(std::string_view head) {
  std::string_view line = head;
  const std::size_t newline = head.find('\n');
  if (newline != std::string_view::npos) {
    line = head.substr(0, newline);
    if (!line.empty() && line.back() == '\r') line.remove_suffix(1);
  }
  const std::string trimmed = trim_js(line);
  static constexpr std::string_view prefix = "ref: refs/heads/";
  if (!trimmed.starts_with(prefix)) return opaque_undefined();
  const std::string name = trimmed.substr(prefix.size());
  if (name.empty()) return opaque_undefined();
  return Json::string(name);
}
[[nodiscard]] cppan::Result<cppan::Json> resolveGitDirectory(std::string_view cwd) {
  std::string current = resolve_single(cwd);
  for (;;) {
    const std::string dot_git = current == "/" ? "/.git" : current + "/.git";
    std::error_code error;
    const auto status = std::filesystem::status(dot_git, error);
    if (!error) {
      if (std::filesystem::is_directory(status)) return Json::string(dot_git);
      if (!std::filesystem::is_regular_file(status)) return opaque_undefined();
      const auto link = read_gitdir(dot_git);
      if (!link) return opaque_undefined();
      const std::string git_dir = resolve_under(current, *link);
      std::error_code dir_error;
      const auto dir_status = std::filesystem::status(git_dir, dir_error);
      if (!dir_error && std::filesystem::is_directory(dir_status)) return Json::string(git_dir);
      return opaque_undefined();
    }
    const std::string parent = dirname_node(current);
    if (parent == current) return opaque_undefined();
    current = parent;
  }
}
}  // namespace git_branch
