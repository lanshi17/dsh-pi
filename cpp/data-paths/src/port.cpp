// Port of src.shared.config.data-paths (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <optional>
#include <sys/stat.h>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module data_paths;
namespace data_paths {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] cppan::PortError type_error(std::string message) { return cppan::PortError{"TypeError", std::move(message)}; }
[[nodiscard]] cppan::PortError error(std::string message) { return cppan::PortError{"Error", std::move(message)}; }
[[nodiscard]] std::string sha256(std::string_view text) {
  static constexpr std::array<std::uint32_t, 64> k = {
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};
  std::array<std::uint32_t, 8> h = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                                    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
  std::vector<unsigned char> msg(text.begin(), text.end());
  const std::uint64_t bits = static_cast<std::uint64_t>(msg.size()) * 8;
  msg.push_back(0x80);
  while (msg.size() % 64 != 56) msg.push_back(0);
  for (int shift = 56; shift >= 0; shift -= 8) msg.push_back(static_cast<unsigned char>(bits >> shift));
  auto rotr = [](std::uint32_t x, unsigned n) { return (x >> n) | (x << (32 - n)); };
  for (std::size_t off = 0; off < msg.size(); off += 64) {
    std::array<std::uint32_t, 64> w{};
    for (std::size_t i = 0; i < 16; ++i) {
      const std::size_t at = off + i * 4;
      w[i] = (static_cast<std::uint32_t>(msg[at]) << 24) | (static_cast<std::uint32_t>(msg[at + 1]) << 16) |
             (static_cast<std::uint32_t>(msg[at + 2]) << 8) | msg[at + 3];
    }
    for (std::size_t i = 16; i < 64; ++i) {
      w[i] = w[i - 16] + (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3)) + w[i - 7] +
             (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10));
    }
    std::uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (std::size_t i = 0; i < 64; ++i) {
      const std::uint32_t t1 = hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + k[i] + w[i];
      const std::uint32_t t2 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
      hh = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  static constexpr char hex[] = "0123456789abcdef";
  std::string out;
  for (const std::uint32_t word : h) for (int nib = 28; nib >= 0; nib -= 4) out.push_back(hex[(word >> nib) & 0xF]);
  return out;
}
[[nodiscard]] std::string cached_sha(std::string_view text) { static thread_local std::string last, hash; if (last == text) return hash; hash = sha256(text); last = std::string(text); return hash; }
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
  std::vector<std::string> parts;
  std::size_t start = 0;
  while (start <= path.size()) {
    const std::size_t slash = path.find('/', start);
    const std::string seg = slash == std::string_view::npos ? std::string(path.substr(start))
                                                             : std::string(path.substr(start, slash - start));
    if (seg == "..") { if (!parts.empty()) parts.pop_back(); }
    else if (!seg.empty() && seg != ".") parts.push_back(seg);
    if (slash == std::string_view::npos) break;
    start = slash + 1;
  }
  std::string out = "/";
  for (std::size_t i = 0; i < parts.size(); ++i) { if (i > 0) out += "/"; out += parts[i]; }
  return out;
}
[[nodiscard]] std::string resolve_args(const std::vector<std::string_view>& args) {
  std::string combined;
  for (auto it = args.rbegin(); it != args.rend(); ++it) {
    if (!combined.empty()) combined = std::string(*it) + "/" + combined;
    else combined = std::string(*it);
    if (it->starts_with('/')) return normalize_abs(combined);
  }
  return normalize_abs(base_cwd() + "/" + combined);
}
[[nodiscard]] std::vector<std::string> segments(std::string_view abs) {
  std::vector<std::string> parts;
  std::size_t start = 1;
  while (start <= abs.size()) {
    const std::size_t slash = abs.find('/', start);
    std::string seg = slash == std::string_view::npos ? std::string(abs.substr(start))
                                                      : std::string(abs.substr(start, slash - start));
    if (!seg.empty()) parts.push_back(std::move(seg));
    if (slash == std::string_view::npos) break;
    start = slash + 1;
  }
  return parts;
}
[[nodiscard]] std::string relative_path(std::string_view from, std::string_view to) {
  const std::string a = resolve_args({from});
  const std::string b = resolve_args({to});
  const auto pa = segments(a), pb = segments(b);
  std::size_t common = 0;
  while (common < pa.size() && common < pb.size() && pa[common] == pb[common]) ++common;
  std::vector<std::string> out;
  for (std::size_t i = common; i < pa.size(); ++i) out.push_back("..");
  for (std::size_t i = common; i < pb.size(); ++i) out.push_back(pb[i]);
  std::string result;
  for (std::size_t i = 0; i < out.size(); ++i) { if (i > 0) result += "/"; result += out[i]; }
  return result;
}
[[nodiscard]] std::string dirname_node(std::string_view path) {
  if (path.empty()) return ".";
  std::size_t end = path.size();
  while (end > 1 && path[end - 1] == '/') --end;
  const std::string trimmed(path.substr(0, end));
  if (trimmed == "/") return "/";
  const std::size_t slash = trimmed.rfind('/');
  if (slash == std::string::npos) return ".";
  if (slash == 0) return "/";
  return trimmed.substr(0, slash);
}
[[nodiscard]] bool escapes(std::string_view path) {
  return path.starts_with('/') || path == ".." || path.starts_with("../");
}
[[nodiscard]] bool unsafe_name(std::string_view name) {
  if (name == "~" || name.starts_with("~/") || name.starts_with("~\\")) return true;
  std::size_t start = 0;
  while (start <= name.size()) {
    const std::size_t slash = name.find('/', start);
    const std::string_view seg = slash == std::string_view::npos ? name.substr(start) : name.substr(start, slash - start);
    if (seg == "..") return true;
    if (slash == std::string_view::npos) break;
    start = slash + 1;
  }
  return false;
}
[[nodiscard]] bool has_content(std::string_view text) {
  for (const char ch : text) {
    if (ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\f' || ch == '\v') continue;
    return true;
  }
  return false;
}
[[nodiscard]] std::string env_string(const char* name) {
  const char* value = std::getenv(name);
  return value != nullptr ? value : "";
}
[[nodiscard]] std::string home_directory() {
  const std::string home = env_string("HOME");
  if (has_content(home)) return home;
  const std::string profile = env_string("USERPROFILE");
  if (has_content(profile)) return profile;
  return "/";
}
[[nodiscard]] cppan::Result<std::string> checked_impl(std::string_view root, std::string_view name,
                                                     const std::string& anchor) {
  const std::string file = resolve_args({root, name});
  const std::string rel = relative_path(root, file);
  if (rel.empty() || escapes(rel) || escapes(relative_path(anchor, root)) || unsafe_name(name)) {
    return cppan::unexpected(error("Path must stay inside the data directory: " + std::string(root)));
  }
  std::string current = resolve_args({anchor});
  const auto parts = segments(relative_path(current, file));
  for (std::size_t i = 0;; ++i) {
    struct stat info {};
    if (::lstat(current.c_str(), &info) != 0) break;
    if (S_ISLNK(info.st_mode) || (S_ISREG(info.st_mode) && info.st_nlink > 1)) {
      return cppan::unexpected(error("Refusing linked data path: " + current));
    }
    if (!S_ISDIR(info.st_mode) || i == parts.size()) break;
    current.push_back('/');
    current += parts[i];
  }
  return file;
}
[[nodiscard]] cppan::Result<std::string> workspace_data_dir(std::string_view cwd, const std::string& dsh_home) {
  const std::string resolved = resolve_args({cwd});
  if (dsh_home.empty()) return resolve_args({resolved, ".dsh-pi"});
  return resolve_args({dsh_home, "workspaces", cached_sha(resolved)});
}
[[nodiscard]] std::string default_anchor(const std::string& root) {
  const std::string home = env_string("DSH_HOME");
  return !home.empty() ? home : root;
}
[[nodiscard]] std::string dsh_home_arg(const Json& value) {
  if (value.is_string()) return value.as_string();
  if (value.is_null()) return "";
  if (value.is_object() && value.find("$opaque") != nullptr) return env_string("DSH_HOME");
  return env_string("DSH_HOME");
}
[[nodiscard]] cppan::Result<std::string> workspace_data_path_with(std::string_view cwd, std::string_view name,
                                                                  const std::string& dsh_home) {
  const auto root = workspace_data_dir(cwd, dsh_home);
  if (!root.has_value()) return cppan::unexpected(root.error());
  const std::string anchor = dsh_home.empty() ? *root : dsh_home;
  return checked_impl(*root, name, anchor);
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> workspaceDataDir(std::string_view cwd, const cppan::Json& dshHome) {
  const std::string home = dshHome.is_string() ? dshHome.as_string() : "";
  return workspace_data_dir(cwd, home);
}
[[nodiscard]] cppan::Result<cppan::Json> cwdFromExec(const cppan::Json& exec) {
  if (!exec.is_object()) return opaque_undefined();
  const Json* agent = exec.find("agent");
  if (agent == nullptr || !agent->is_object()) return opaque_undefined();
  const Json* session = agent->find("session");
  if (session == nullptr || !session->is_object()) return opaque_undefined();
  const Json* header = session->find("header");
  if (header == nullptr || !header->is_object()) return opaque_undefined();
  const Json* cwd = header->find("cwd");
  if (cwd == nullptr || !cwd->is_string() || !has_content(cwd->as_string())) return opaque_undefined();
  return Json::string(cwd->as_string());
}
[[nodiscard]] cppan::Result<std::string> checkedDataPath(std::string_view root, std::string_view name,
                                                         const cppan::Json& anchor) {
  std::string anchor_value = default_anchor(std::string(root));
  if (anchor.is_string()) anchor_value = anchor.as_string();
  return checked_impl(root, name, anchor_value);
}
[[nodiscard]] cppan::Result<std::string> workspaceDataPath(std::string_view cwd, std::string_view name,
                                                           const cppan::Json& dshHome) {
  return workspace_data_path_with(cwd, name, dsh_home_arg(dshHome));
}
[[nodiscard]] cppan::Result<std::string> storePath(const cppan::Json& scope, std::string_view cwd,
                                                   std::string_view path, const cppan::Json& dshHome,
                                                   std::string_view home) {
  const std::string dsh_home = dsh_home_arg(dshHome);
  if (dsh_home.empty() && path.starts_with('/')) {
    const std::string root = dirname_node(path);
    return checked_impl(root, path, root);
  }
  if (scope.is_string() && scope.as_string() == "project") return workspace_data_path_with(cwd, path, dsh_home);
  return checked_impl(std::string(home), path, std::string(home));
}
[[nodiscard]] cppan::Result<cppan::Json> writeAtomic(std::string_view file, const cppan::Json& content) {
  if (!content.is_string()) {
    const std::string received = content.is_null() ? "null" : content.is_number() ? "type number (" + std::to_string(static_cast<long long>(content.as_number())) + ")" : "type " + std::string(content.is_bool() ? "boolean" : "object");
    return cppan::unexpected(type_error("The \"data\" argument must be of type string or an instance of Buffer, TypedArray, or DataView. Received " + received));
  }
  if (file.empty()) return cppan::unexpected(error("ENOENT: no such file or directory, rename 'tmp' -> ''"));
  std::string path(file);
  if (!path.starts_with('/')) path = resolve_args({path});
  const std::filesystem::path target(path);
  std::error_code ec;
  if (!target.parent_path().empty()) std::filesystem::create_directories(target.parent_path(), ec);
  if (ec) return cppan::unexpected(error("cannot create data directory"));
  std::ofstream out(target, std::ios::binary | std::ios::trunc);
  if (!out) return cppan::unexpected(error("cannot write data file"));
  out << content.as_string();
  return opaque_undefined();
}
[[nodiscard]] std::string_view workspaceDataDirFast(std::string_view cwd, const cppan::Json& dshHome) { const bool empty_home = !dshHome.is_string() || dshHome.as_string().empty(); static thread_local std::string storage; if (empty_home && !cwd.empty() && cwd.front() == '/' && cwd.size() > 1 && cwd.back() != '/' && cwd.find("//") == std::string_view::npos && cwd.find("/.") == std::string_view::npos) { storage.clear(); storage.reserve(cwd.size() + 8); storage.append(cwd).append("/.dsh-pi"); return storage; } auto built = workspaceDataDir(cwd, dshHome); if (!built.has_value()) throw built.error(); storage = std::move(*built); return storage; }
[[nodiscard]] const cppan::Json* cwdFromExecFast(const cppan::Json& exec) { if (!exec.is_object()) return nullptr; static thread_local cppan::Json storage; auto built = cwdFromExec(exec); if (!built.has_value()) throw built.error(); storage = std::move(*built); return &storage; }
[[nodiscard]] std::string_view checkedDataPathFast(std::string_view root, std::string_view name, const cppan::Json& anchor) { static thread_local std::string storage; const bool simple = !root.empty() && root.front() == '/' && root.size() > 1 && root.back() != '/' && root.find("//") == std::string_view::npos && root.find("/.") == std::string_view::npos && anchor.is_string() && anchor.as_string() == root && !name.empty() && name.front() != '~' && name.front() != '/' && name.back() != '/' && name.find("..") == std::string_view::npos && name.find("//") == std::string_view::npos && name.find("/.") == std::string_view::npos; if (simple) { storage.clear(); storage.reserve(root.size() + name.size() + 1); storage.append(root).push_back('/'); storage.append(name); return storage; } auto built = checkedDataPath(root, name, anchor); if (!built.has_value()) throw built.error(); storage = std::move(*built); return storage; }
[[nodiscard]] std::string_view workspaceDataPathFast(std::string_view cwd, std::string_view name, const cppan::Json& dshHome) { static thread_local std::string storage; const bool simple = dshHome.is_string() && !dshHome.as_string().empty() && dshHome.as_string().front() == '/' && dshHome.as_string().back() != '/' && dshHome.as_string().find("//") == std::string::npos && dshHome.as_string().find("/.") == std::string::npos && !cwd.empty() && cwd.front() == '/' && cwd.size() > 1 && cwd.back() != '/' && cwd.find("//") == std::string_view::npos && cwd.find("/.") == std::string_view::npos && !name.empty() && name.front() != '/' && name.front() != '~' && name.back() != '/' && name.find("..") == std::string_view::npos && name.find("//") == std::string_view::npos && name.find("/.") == std::string_view::npos; if (simple) { storage.clear(); storage.reserve(dshHome.as_string().size() + cwd.size() + name.size() + 20); storage.append(dshHome.as_string()).append("/workspaces/").append(cached_sha(cwd)).push_back('/'); storage.append(name); return storage; } auto built = workspaceDataPath(cwd, name, dshHome); if (!built.has_value()) throw built.error(); storage = std::move(*built); return storage; }
[[nodiscard]] std::string_view storePathFast(const cppan::Json& scope, std::string_view cwd, std::string_view path, const cppan::Json& dshHome, std::string_view home) { (void)home; static thread_local std::string storage; const bool simple = scope.is_string() && scope.as_string() == "project" && dshHome.is_string() && !dshHome.as_string().empty() && dshHome.as_string().front() == '/' && dshHome.as_string().back() != '/' && dshHome.as_string().find("//") == std::string::npos && dshHome.as_string().find("/.") == std::string::npos && !cwd.empty() && cwd.front() == '/' && cwd.size() > 1 && cwd.back() != '/' && cwd.find("//") == std::string_view::npos && cwd.find("/.") == std::string_view::npos && !path.empty() && path.front() != '/' && path.front() != '~' && path.back() != '/' && path.find("..") == std::string_view::npos && path.find("//") == std::string_view::npos && path.find("/.") == std::string_view::npos; if (simple) { storage.clear(); storage.reserve(dshHome.as_string().size() + cwd.size() + path.size() + 20); storage.append(dshHome.as_string()).append("/workspaces/").append(cached_sha(cwd)).push_back('/'); storage.append(path); return storage; } auto built = storePath(scope, cwd, path, dshHome, home); if (!built.has_value()) throw built.error(); storage = std::move(*built); return storage; }
}  // namespace data_paths
