// Port of src.shared.config.provider-config-file (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module provider_config_file;
namespace provider_config_file {
namespace {
[[nodiscard]] std::string normalize_posix(std::string_view path) {
  const bool absolute = !path.empty() && path.front() == '/';
  std::vector<std::string> segments;
  for (std::size_t start = 0; start <= path.size();) {
    const std::size_t slash = path.find('/', start);
    const std::string seg = slash == std::string_view::npos
        ? std::string(path.substr(start))
        : std::string(path.substr(start, slash - start));
    if (seg == "..") {
      if (!segments.empty() && segments.back() != "..") segments.pop_back();
      else if (!absolute) segments.push_back("..");
    } else if (!seg.empty() && seg != ".") {
      segments.push_back(seg);
    }
    if (slash == std::string_view::npos) break;
    start = slash + 1;
  }
  if (absolute) {
    std::string out = "/";
    for (std::size_t i = 0; i < segments.size(); ++i) {
      if (i != 0) out.push_back('/');
      out += segments[i];
    }
    return out;
  }
  if (segments.empty()) return ".";
  std::string out;
  for (std::size_t i = 0; i < segments.size(); ++i) {
    if (i != 0) out.push_back('/');
    out += segments[i];
  }
  return out;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> providerConfigDir(std::string_view home) {
  std::string combined(home);
  if (!combined.empty()) combined.push_back('/');
  combined += ".dsh-pi/agent";
  return normalize_posix(combined);
}
}  // namespace provider_config_file
