// Port of bin.local-data (js) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cerrno>
#include <cstddef>
#include <cstring>
#include <filesystem>
#include <string>
#include <system_error>
#include <vector>
#include <sys/stat.h>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
#include "cppan/local_data_support.hpp"
module local_data;

namespace local_data {
namespace {
using cppan::Json;
[[nodiscard]] std::string ld_string(const Json& value, const char* label) {
  if (!value.is_string()) throw cppan::PortError{"TypeError", std::string(label) + " must be a string"};
  return value.as_string();
}
[[nodiscard]] std::string node_join(const std::vector<std::string>& parts) {
  std::filesystem::path joined;
  for (const std::string& part : parts) {
    if (part.empty()) continue;
    if (std::filesystem::path(part).is_absolute()) joined = std::filesystem::path(part);
    else joined /= std::filesystem::path(part);
  }
  return joined.lexically_normal().generic_string();
}
[[nodiscard]] std::string private_dir(const Json& parent_json, const Json& name_json) {
  const std::string parent = ld_string(parent_json, "parent");
  const std::string name = ld_string(name_json, "name");
  const std::string dir = node_join({parent, name});
  if (::mkdir(dir.c_str(), 0700) != 0) {
    if (errno != EEXIST) throw cppan::PortError{"Error", std::strerror(errno)};
    struct stat info {};
    if (::lstat(dir.c_str(), &info) != 0) throw cppan::PortError{"Error", "cannot stat " + dir};
    const bool is_dir = S_ISDIR(info.st_mode) && !S_ISLNK(info.st_mode);
    if (!is_dir) throw cppan::PortError{"Error", "Expected a private directory at " + dir};
    if ((info.st_mode & 077) != 0) ::chmod(dir.c_str(), 0700);
  }
  return dir;
}
[[nodiscard]] bool packaged_impl(const std::string& root) {
  std::string segment;
  for (std::size_t i = 0; i <= root.size(); ++i) {
    if (i == root.size() || root[i] == '/' || root[i] == '\\') {
      if (segment == "node_modules") return true;
      segment.clear();
    } else segment.push_back(root[i]);
  }
  return false;
}
void check_links(const std::string& dir) {
  std::error_code ec;
  std::filesystem::directory_iterator it(dir, ec);
  if (ec) throw cppan::PortError{"Error", ec.message()};
  std::vector<std::filesystem::directory_entry> entries;
  for (; it != std::filesystem::directory_iterator(); it.increment(ec)) {
    if (ec) break;
    entries.push_back(*it);
  }
  std::sort(entries.begin(), entries.end(), [](const auto& a, const auto& b) {
    return a.path().filename().string() < b.path().filename().string();
  });
  for (const auto& entry : entries) {
    const std::string path = node_join({dir, entry.path().filename().string()});
    std::error_code sec;
    const auto st = entry.symlink_status(sec);
    if (std::filesystem::is_symlink(st)) throw cppan::PortError{"Error", "Refusing redirected program data: " + path};
    const std::string name = entry.path().filename().string();
    if (std::filesystem::is_directory(st) && name != "node_modules") check_links(path);
  }
}
}  // namespace

[[nodiscard]] cppan::Result<cppan::Json> privateDirectory(const cppan::Json& parent, const cppan::Json& name) {
  try {
    return Json::string(private_dir(parent, name));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<cppan::Json> packaged(const cppan::Json& root) {
  try {
    return Json::boolean(packaged_impl(ld_string(root, "root")));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<cppan::Json> localEnvironment(const cppan::Json& root_json, const cppan::Json& host_home_json) {
  try {
    const std::string root = ld_string(root_json, "root");
    const std::string host_home = ld_string(host_home_json, "hostHome");
    const std::string home = packaged_impl(root)
      ? private_dir(Json::string(private_dir(Json::string(host_home), Json::string(".dsh-pi"))), Json::string("data"))
      : private_dir(Json::string(root), Json::string("data"));
    const Json home_json = Json::string(home);
    const std::string dsh = private_dir(home_json, Json::string("dsh"));
    const Json dsh_json = Json::string(dsh);
    private_dir(home_json, Json::string("tmp"));
    const std::string cache = private_dir(home_json, Json::string("cache"));
    private_dir(home_json, Json::string("config"));
    private_dir(home_json, Json::string("state"));
    const std::string user = private_dir(home_json, Json::string(".dsh-pi"));
    const std::string profiles = private_dir(dsh_json, Json::string("profiles"));
    for (const char* dir : {"state", "workspaces", "attachments", "storages", "cache"}) private_dir(dsh_json, Json::string(dir));
    private_dir(Json::string(node_join({dsh, "state"})), Json::string("dsh-pi-runtime"));
    for (const char* dir : {"npm", "pnpm", "corepack", "bun"}) private_dir(Json::string(cache), Json::string(dir));
    check_links(profiles);
    std::error_code ec;
    std::filesystem::directory_iterator uit(user, ec);
    if (ec) throw cppan::PortError{"Error", ec.message()};
    for (; uit != std::filesystem::directory_iterator(); uit.increment(ec)) {
      if (ec) break;
      std::error_code sec;
      if (std::filesystem::is_symlink(uit->symlink_status(sec))) {
        throw cppan::PortError{"Error", "Refusing redirected preference: " + uit->path().filename().string()};
      }
    }
    return Json::string(dsh);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace local_data
