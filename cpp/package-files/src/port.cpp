// Port of src.shared.config.package-files (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstdlib>
#include <unistd.h>
#include <filesystem>
#include <string>
#include <string_view>
#include <vector>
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
}  // namespace package_files
