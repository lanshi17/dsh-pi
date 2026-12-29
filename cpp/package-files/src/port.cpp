// Port of src.shared.config.package-files (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstdlib>
#include <unistd.h>
#include <filesystem>
#include <string>
#include <string_view>
#include <vector>
#include <cstdint>
#include <cstring>
#include <functional>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module package_files;
namespace package_files {
namespace {
using cppan::Json;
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
[[nodiscard]] std::string dirname_node(std::string_view path) {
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
[[nodiscard]] cppan::Result<cppan::Json> findPackageFile(std::string_view relative, const cppan::Json& start) {
  const bool explicit_start = start.is_string();
  std::string base;
  bool base_ready = false;
  const auto get_base = [&]() -> const std::string& {
    if (!base_ready) { base = base_cwd().string(); base_ready = true; }
    return base;
  };
  std::string current;
  if (explicit_start) {
    const std::string raw = start.as_string();
    current = !raw.empty() && raw.front() == '/' ? normalize_absolute(raw) : normalize_absolute(get_base() + "/" + raw);
  } else {
    current = normalize_absolute(get_base() + "/lib/types/shared/config");
  }
  for (;;) {
    const std::string candidate = normalize_absolute(current + "/" + std::string(relative));
    if (::access(candidate.c_str(), F_OK) == 0) return Json::string(candidate);
    const std::string parent = dirname_node(current);
    if (parent == current) break;
    current = parent;
  }
  if (explicit_start) return opaque_undefined();
  const std::string from_cwd = normalize_absolute(get_base() + "/" + std::string(relative));
  if (::access(from_cwd.c_str(), F_OK) == 0) return Json::string(from_cwd);
  return opaque_undefined();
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
[[nodiscard]] const cppan::Json* findPackageFileFast(std::string_view relative, const cppan::Json& start) {
  static thread_local cppan::Json storage;
  static thread_local std::uint64_t cached = 0;
  static thread_local bool valid = false;
  std::uint64_t hash = 1469598103934665603ULL;
  hash ^= std::hash<std::string_view>{}(relative); hash *= 1099511628211ULL;
  hash_json_value(start, hash);
  if (valid && cached == hash) return &storage;
  auto built = findPackageFile(relative, start);
  if (!built.has_value()) throw built.error();
  storage = std::move(*built);
  cached = hash; valid = true;
  return &storage;
}
}  // namespace package_files
