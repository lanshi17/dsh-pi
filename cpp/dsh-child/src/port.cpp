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

[[nodiscard]] DshInvocationFast dshInvocationFast(const cppan::Json& args, const cppan::Json& env) {
  if (!args.is_array()) throw cppan::PortError{"TypeError", "args is not an array"};
#ifdef _WIN32
  throw cppan::PortError{"Error", "Windows DSH invocation is not supported by this port"};
#else
  if (env.is_null()) throw cppan::PortError{"TypeError", "Cannot read properties of null (reading 'DSH_PI_DSH')"};
  std::string_view command = "dsh";
  if (env.is_object()) {
    const cppan::Json* configured = env.find("DSH_PI_DSH");
    if (configured != nullptr && configured->is_string() && !configured->as_string().empty()) {
      command = configured->as_string();
    }
  }
  return DshInvocationFast{command, &args, &env};
#endif
}
[[nodiscard]] bool compatibleDshVersionFast(const cppan::Json& version) {
  if (!version.is_string()) return false;
  return compatible_version_impl(version.as_string());
}
[[nodiscard]] cppan::Result<cppan::Json> dshInvocation(const cppan::Json& args, const cppan::Json& env) {
  try {
    const DshInvocationFast result = dshInvocationFast(args, env);
    cppan::Json::Object out;
    out.emplace_back("command", cppan::Json::string(std::string(result.command)));
    out.emplace_back("args", *result.args);
    out.emplace_back("env", *result.env);
    return cppan::Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<cppan::Json> compatibleDshVersion(const cppan::Json& version) {
  return cppan::Json::boolean(compatibleDshVersionFast(version));
}
}  // namespace dsh_child
