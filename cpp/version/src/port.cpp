// Port of src.shared.config.version (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <optional>
#include <string>
#include <string_view>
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
    std::filesystem::path canonical = std::filesystem::canonical(pwd, error);
    if (!error) return canonical;
    std::filesystem::path absolute = std::filesystem::absolute(pwd, error);
    if (!error) return absolute;
  }
  return std::filesystem::current_path(error);
}
[[nodiscard]] std::optional<std::filesystem::path> find_package() {
  const std::filesystem::path candidate = base_cwd() / "package.json";
  std::error_code error;
  if (std::filesystem::exists(candidate, error)) return candidate;
  return std::nullopt;
}
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] std::optional<std::string> package_version() {
  const auto path = find_package();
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
[[nodiscard]] cppan::Result<std::string> pluginVersion() {
  static std::optional<std::string> cached;
  if (cached.has_value()) return *cached;
  cached = package_version().value_or("0.0.0");
  return *cached;
}
[[nodiscard]] cppan::Result<cppan::Json> pluginRoot() {
  const auto path = find_package();
  if (!path) return opaque_undefined();
  return Json::string(path->parent_path().string());
}
}  // namespace version
