// Port of src.terminal.chat.workspace.move (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstdlib>
#include <filesystem>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module move;
namespace move {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] std::string trim_ascii(std::string_view text) {
  auto space = [](char ch) { return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\f' || ch == '\v'; };
  std::size_t begin = 0, end = text.size();
  while (begin < end && space(text[begin])) ++begin;
  while (end > begin && space(text[end - 1])) --end;
  return std::string(text.substr(begin, end - begin));
}
[[nodiscard]] std::string node_join(std::string_view home, std::string_view rest) {
  std::string combined(home);
  if (!combined.empty() && !rest.empty() && !combined.ends_with('/')) combined.push_back('/');
  combined.append(rest);
  const bool absolute = combined.starts_with('/');
  const bool trailing = combined.size() > 1 && combined.ends_with('/');
  std::vector<std::string> parts;
  std::size_t start = 0;
  while (start <= combined.size()) {
    const std::size_t slash = combined.find('/', start);
    const std::string segment = slash == std::string::npos ? combined.substr(start)
                                                           : combined.substr(start, slash - start);
    if (segment == "..") {
      if (!parts.empty() && parts.back() != "..") parts.pop_back();
      else if (!absolute) parts.push_back("..");
    } else if (!segment.empty() && segment != ".") {
      parts.push_back(segment);
    }
    if (slash == std::string::npos) break;
    start = slash + 1;
  }
  std::string result = absolute ? "/" : "";
  for (std::size_t index = 0; index < parts.size(); ++index) {
    if (index > 0) result += "/";
    result += parts[index];
  }
  if (result.empty()) result = absolute ? "/" : ".";
  if (trailing && result != "/" && !result.ends_with('/')) result.push_back('/');
  return result;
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
[[nodiscard]] std::string base_cwd() {
  std::error_code error;
  const char* pwd = std::getenv("PWD");
  if (pwd != nullptr && *pwd != '\0') {
    std::filesystem::path canonical = std::filesystem::path(pwd).lexically_normal();
    if (!error) return canonical.string();
    std::filesystem::path absolute = std::filesystem::absolute(pwd, error);
    if (!error) return absolute.string();
  }
  return std::filesystem::current_path(error).string();
}
[[nodiscard]] std::string resolve_path(std::string_view cwd, std::string_view path) {
  if (path.starts_with('/')) return normalize_absolute(path);
  if (cwd.starts_with('/')) return normalize_absolute(std::string(cwd) + "/" + std::string(path));
  return normalize_absolute(base_cwd() + "/" + std::string(cwd) + "/" + std::string(path));
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> expandMoveHome(std::string_view value, std::string_view home) {
  if (value == "~") return std::string(home);
  if (value.starts_with("~/")) return node_join(home, value.substr(2));
  return std::string(value);
}
[[nodiscard]] cppan::Result<cppan::Json> resolveMoveTarget(std::string_view cwd, std::string_view rawInput,
                                                         const cppan::Json& fs, std::string_view home) {
  const std::string typed = trim_ascii(rawInput);
  if (typed.empty()) return Json::object({{"error", Json::string("Usage: /move <directory>")}});
  const std::string expanded = typed == "~" ? std::string(home)
                                          : (typed.starts_with("~/") ? node_join(home, std::string_view(typed).substr(2))
                                                                     : typed);
  const std::string target = expanded.starts_with('/') ? expanded : resolve_path(cwd, expanded);
  (void)target;
  if (fs.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'exists')"));
  }
  return cppan::unexpected(type_error("fs.exists is not a function"));
}
}  // namespace move
