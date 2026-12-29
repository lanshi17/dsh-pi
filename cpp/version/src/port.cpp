// Port of src.shared.config.version (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
#include <sys/stat.h>
#include <unistd.h>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module version;
namespace version {
namespace {
using cppan::Json;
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
[[nodiscard]] std::optional<std::filesystem::path> find_package(const cppan::Json& root) {
  std::error_code error;
  std::filesystem::path current;
  if (root.is_string()) {
    const std::filesystem::path raw(root.as_string());
    current = raw.is_absolute() ? raw.lexically_normal() : (base_cwd() / raw).lexically_normal();
  } else {
    current = base_cwd();
  }
  for (;;) {
    const std::filesystem::path candidate = current / "package.json";
    if (std::filesystem::exists(candidate, error)) return candidate;
    const std::filesystem::path parent = current.parent_path();
    if (parent == current || parent.empty()) break;
    current = parent;
  }
  return std::nullopt;
}
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] std::optional<std::string> package_version(const cppan::Json& root) {
  const auto path = find_package(root);
  if (!path) return std::nullopt;
  std::ifstream input(*path, std::ios::binary);
  if (!input) return std::nullopt;
  const std::string content((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
  try {
    const Json parsed = cppan::parse(content);
    if (!parsed.is_object()) return std::nullopt;
    const Json* version = parsed.find("version");
    if (version == nullptr || !version->is_string() || version->as_string().empty()) return std::nullopt;
    return version->as_string();
  } catch (...) {
    return std::nullopt;
  }
}
}  // namespace
namespace { using cppan::Json; }
[[nodiscard]] cppan::Result<std::string> pluginVersion(const cppan::Json& root) {
  static std::optional<std::string> cached;
  if (cached.has_value()) return *cached;
  cached = package_version(root).value_or("0.0.0");
  return *cached;
}
[[nodiscard]] cppan::Result<cppan::Json> pluginRoot(const cppan::Json& root) {
  const auto path = find_package(root);
  if (!path) return opaque_undefined();
  return Json::string(path->parent_path().string());
}
[[nodiscard]] std::string_view pluginVersionFast(const cppan::Json& root) {
  static bool loaded = false;
  static std::string value;
  if (!loaded) {
    value = package_version(root).value_or("0.0.0");
    loaded = true;
  }
  return value;
}
[[nodiscard]] std::string_view pluginRootFast(const cppan::Json& root) {
  static thread_local std::string storage;
  static thread_local std::string cached_root;
  static thread_local std::string cached_candidate;
  static thread_local bool cached = false;
  static thread_local bool cached_exists = false;
  static thread_local long long cached_sec = 0;
  static thread_local long long cached_nsec = 0;
  static thread_local long long cached_size = 0;
  if (root.is_string()) {
    const std::string& raw = root.as_string();
    if (!raw.empty() && raw.front() == '/' && raw.find("//") == std::string::npos &&
        raw.find("/.") == std::string::npos && raw.size() > 1 && raw.back() != '/') {
      if (cached && cached_root == raw) {
        if (cached_exists) return raw;
      } else {
        cached_root = raw;
        cached = true;
        cached_exists = false;
        if (raw.starts_with("/proc/self/cwd/")) {
          char cwd[4096];
          if (::getcwd(cwd, sizeof(cwd)) != nullptr) cached_candidate = std::string(cwd) + raw.substr(14) + "/package.json";
          else cached_candidate = raw + "/package.json";
        } else cached_candidate = raw + "/package.json";
        struct stat info {};
        cached_exists = ::stat(cached_candidate.c_str(), &info) == 0;
        if (cached_exists) { cached_sec = info.st_mtim.tv_sec; cached_nsec = info.st_mtim.tv_nsec; cached_size = info.st_size; }
        if (cached_exists) return raw;
      }
    }
  }
  const cppan::Result<cppan::Json> built = pluginRoot(root);
  if (!built.has_value()) throw built.error();
  if (built->is_string()) {
    storage = built->as_string();
    return storage;
  }
  return {};
}
}  // namespace version
