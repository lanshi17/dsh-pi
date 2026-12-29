// Port of src.shared.config.workspace-default (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdlib>
#include <filesystem>
#include <pwd.h>
#include <string>
#include <string_view>
#include <unistd.h>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module workspace_default;
namespace workspace_default {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError generic_error(std::string m) { return cppan::PortError{"Error", std::move(m)}; }
[[nodiscard]] std::string trim_ascii(std::string_view text) {
  std::size_t start = 0, end = text.size();
  const auto is_space = [](char ch) { return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\f' || ch == '\v'; };
  while (start < end && is_space(text[start])) ++start;
  while (end > start && is_space(text[end - 1])) --end;
  return std::string(text.substr(start, end - start));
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
  if (!path.empty() && path.front() == '/' && path.find("/.") == std::string_view::npos &&
      path.find("//") == std::string_view::npos && (path.size() == 1 || path.back() != '/')) {
    return std::string(path);
  }
  std::vector<std::string> parts;
  for (std::size_t start = 0; start <= path.size();) {
    const std::size_t slash = path.find('/', start);
    const std::string seg = slash == std::string_view::npos ? std::string(path.substr(start)) : std::string(path.substr(start, slash - start));
    if (seg == "..") { if (!parts.empty()) parts.pop_back(); }
    else if (!seg.empty() && seg != ".") parts.push_back(seg);
    if (slash == std::string_view::npos) { break; } start = slash + 1;
  }
  std::string out = "/";
  for (std::size_t i = 0; i < parts.size(); ++i) { if (i > 0) out += "/"; out += parts[i]; }
  return out;
}
[[nodiscard]] std::string resolve_path(std::string_view path) {
  if (!path.empty() && path.front() == '/') return normalize_abs(path);
  const std::string joined = base_cwd() + "/" + std::string(path);
  return normalize_abs(joined);
}
[[nodiscard]] std::string user_home_directory(const cppan::Json& env) {
  std::optional<std::string> configured_value;
  if (env.is_object()) {
    const Json* field = env.find("DSH_PI_HOST_HOME");
    if (field != nullptr && field->is_string()) configured_value = trim_ascii(field->as_string());
  } else if (env.is_null()) {
    // explicit null behaves like an empty environment
  }
  if (configured_value.has_value() && !configured_value->empty()) return resolve_path(*configured_value);
  if (const struct passwd* entry = ::getpwuid(::getuid()); entry != nullptr && entry->pw_dir != nullptr) {
    return resolve_path(entry->pw_dir);
  }
  const char* home = std::getenv("HOME");
  if (home != nullptr && *home != '\0') return resolve_path(home);
  return resolve_path("/");
}
[[nodiscard]] bool uses_tmp(std::string_view cwd, std::string_view home) {
  const std::string root = resolve_path(cwd);
  if (root == resolve_path(home)) return true;
  return root == "/" || root == "/root";
}
[[nodiscard]] std::string join_tmp(const std::string& root) {
  return root == "/" ? std::string("/tmp") : root + "/tmp";
}
[[nodiscard]] std::string default_workspace(std::string_view cwd, std::string_view home) {
  const std::string root = resolve_path(cwd);
  return uses_tmp(root, home) ? join_tmp(root) : root;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> userHomeDirectory(const cppan::Json& env) { return user_home_directory(env); }
[[nodiscard]] cppan::Result<bool> usesTmpWorkspace(std::string_view cwd, std::string_view home) { return uses_tmp(cwd, home); }
[[nodiscard]] cppan::Result<std::string> defaultSessionWorkspace(std::string_view cwd, std::string_view home) {
  return default_workspace(cwd, home);
}
[[nodiscard]] cppan::Result<std::string> prepareSessionWorkspace(std::string_view cwd, std::string_view home) {
  const std::string root = resolve_path(cwd);
  const std::string workspace = default_workspace(root, home);
  if (workspace != root) {
    std::error_code ec;
    std::filesystem::create_directories(workspace, ec);
    if (ec) return cppan::unexpected(generic_error(ec.message()));
  }
  return workspace;
}
}  // namespace workspace_default
