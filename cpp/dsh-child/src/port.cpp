// Port of bin.dsh-child (js) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <string>
#include <string_view>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
#include "cppan/dsh_child_support.hpp"
module dsh_child;

namespace dsh_child {
namespace {
using cppan::Json;
[[nodiscard]] bool version_char_ok(char ch) {
  return (ch >= '0' && ch <= '9') || (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch == '-';
}
[[nodiscard]] bool compatible_version_impl(const std::string& version) {
  if (version.size() < 5 || version.compare(0, 4, "0.4.") != 0) return false;
  std::size_t i = 4;
  std::string patch;
  if (i < version.size() && version[i] == '0') { patch = "0"; ++i; }
  else if (i < version.size() && version[i] >= '1' && version[i] <= '9') {
    const std::size_t start = i;
    while (i < version.size() && version[i] >= '0' && version[i] <= '9') ++i;
    patch = version.substr(start, i - start);
  } else return false;
  std::string pre_kind, pre_num;
  if (i < version.size() && version[i] == '-') {
    ++i;
    if (i + 5 <= version.size() && version.compare(i, 5, "alpha") == 0) { pre_kind = "alpha"; i += 5; }
    else if (i + 2 <= version.size() && version.compare(i, 2, "rc") == 0) { pre_kind = "rc"; i += 2; }
    else return false;
    if (i >= version.size() || version[i] != '.') return false;
    ++i;
    if (i < version.size() && version[i] == '0') { pre_num = "0"; ++i; }
    else if (i < version.size() && version[i] >= '1' && version[i] <= '9') {
      const std::size_t start = i;
      while (i < version.size() && version[i] >= '0' && version[i] <= '9') ++i;
      pre_num = version.substr(start, i - start);
    } else return false;
  }
  if (i < version.size() && version[i] == '+') {
    ++i;
    if (i >= version.size()) return false;
    bool group_start = true;
    for (; i < version.size(); ++i) {
      const char ch = version[i];
      if (ch == '.') { if (group_start) return false; group_start = true; continue; }
      if (!version_char_ok(ch)) return false;
      group_start = false;
    }
    if (group_start) return false;
  }
  if (i != version.size()) return false;
  if (patch != "0" || pre_kind.empty()) return true;
  if (pre_kind != "rc") return false;
  return pre_num != "0";
}
}  // namespace

[[nodiscard]] cppan::Result<cppan::Json> dshInvocation(const cppan::Json& args, const cppan::Json& env) {
  if (!args.is_array()) return cppan::unexpected(cppan::PortError{"TypeError", "args is not an array"});
#ifdef _WIN32
  return cppan::unexpected(cppan::PortError{"Error", "Windows DSH invocation is not supported by this port"});
#else
  std::string command = "dsh";
  if (env.is_object()) {
    const Json* configured = env.find("DSH_PI_DSH");
    if (configured != nullptr && configured->is_string() && !configured->as_string().empty()) command = configured->as_string();
  } else if (env.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'DSH_PI_DSH')"});
  }
  Json::Object out;
  out.emplace_back("command", Json::string(command));
  out.emplace_back("args", args);
  out.emplace_back("env", env);
  return Json::object(std::move(out));
#endif
}

[[nodiscard]] cppan::Result<cppan::Json> compatibleDshVersion(const cppan::Json& version) {
  if (!version.is_string()) return Json::boolean(false);
  return Json::boolean(compatible_version_impl(version.as_string()));
}
}  // namespace dsh_child
