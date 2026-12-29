// Shared filesystem, path and prompt helpers for the rules C++23 module port.
#pragma once
#include <array>
#include <cerrno>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <system_error>
#include <vector>
#include <sys/stat.h>
#include <unistd.h>
#include "cppan/json.hpp"
#include "cppan/wire.hpp"

namespace dshfs {
using cppan::Json;
// --- filesystem + sha256 helpers for workspace ledger storage ---
[[nodiscard]] std::string trim_trailing_slash(std::string value) {
  while (value.size() > 1 && value.back() == '/') value.pop_back();
  return value;
}

[[nodiscard]] std::string resolve_path(std::string_view path_text) {
  std::filesystem::path path(path_text);
  if (path.empty()) path = ".";
  if (!path.is_absolute()) path = std::filesystem::current_path() / path;
  return trim_trailing_slash(path.lexically_normal().string());
}

[[nodiscard]] std::string resolve_parts(std::initializer_list<std::string_view> parts) {
  std::filesystem::path joined;
  for (const std::string_view part : parts) {
    if (part.empty()) continue;
    if (std::filesystem::path(part).is_absolute()) joined = std::filesystem::path(part);
    else joined /= std::filesystem::path(part);
  }
  if (joined.empty()) return resolve_path(".");
  return resolve_path(joined.string());
}

[[nodiscard]] std::string relative_path(std::string_view from_text, std::string_view to_text) {
  std::filesystem::path from(from_text);
  std::filesystem::path to(to_text);
  const auto rel = to.lexically_relative(from);
  if (rel.empty()) return "";
  const std::string text = rel.generic_string();
  return text == "." ? "" : text;
}

[[nodiscard]] bool starts_with(std::string_view text, std::string_view prefix) {
  return text.size() >= prefix.size() && text.substr(0, prefix.size()) == prefix;
}

[[nodiscard]] bool escapes_path(std::string_view path) {
  return (!path.empty() && std::filesystem::path(path).is_absolute()) || path == ".." || starts_with(path, "../");
}

[[nodiscard]] bool dangerous_name(std::string_view name) {
  if (!name.empty() && name.front() == '~' &&
      (name.size() == 1 || name[1] == '/' || name[1] == '\\')) return true;
  for (std::size_t i = 0; i + 1 < name.size(); ++i) {
    if (name[i] == '.' && name[i + 1] == '.') {
      const bool left = i == 0 || name[i - 1] == '/' || name[i - 1] == '\\';
      const bool right = i + 2 == name.size() || name[i + 2] == '/' || name[i + 2] == '\\';
      if (left && right) return true;
    }
  }
  return false;
}

[[nodiscard]] std::string sha256_hex(std::string_view data) {
  static constexpr std::array<std::uint32_t, 64> k = {
      0x428a2f98u, 0x71374491u, 0xb5c0fbcfu, 0xe9b5dba5u, 0x3956c25bu, 0x59f111f1u,
      0x923f82a4u, 0xab1c5ed5u, 0xd807aa98u, 0x12835b01u, 0x243185beu, 0x550c7dc3u,
      0x72be5d74u, 0x80deb1feu, 0x9bdc06a7u, 0xc19bf174u, 0xe49b69c1u, 0xefbe4786u,
      0x0fc19dc6u, 0x240ca1ccu, 0x2de92c6fu, 0x4a7484aau, 0x5cb0a9dcu, 0x76f988dau,
      0x983e5152u, 0xa831c66du, 0xb00327c8u, 0xbf597fc7u, 0xc6e00bf3u, 0xd5a79147u,
      0x06ca6351u, 0x14292967u, 0x27b70a85u, 0x2e1b2138u, 0x4d2c6dfcu, 0x53380d13u,
      0x650a7354u, 0x766a0abbu, 0x81c2c92eu, 0x92722c85u, 0xa2bfe8a1u, 0xa81a664bu,
      0xc24b8b70u, 0xc76c51a3u, 0xd192e819u, 0xd6990624u, 0xf40e3585u, 0x106aa070u,
      0x19a4c116u, 0x1e376c08u, 0x2748774cu, 0x34b0bcb5u, 0x391c0cb3u, 0x4ed8aa4au,
      0x5b9cca4fu, 0x682e6ff3u, 0x748f82eeu, 0x78a5636fu, 0x84c87814u, 0x8cc70208u,
      0x90befffau, 0xa4506cebu, 0xbef9a3f7u, 0xc67178f2u,
  };
  std::uint32_t h[8] = {0x6a09e667u, 0xbb67ae85u, 0x3c6ef372u, 0xa54ff53au,
                        0x510e527fu, 0x9b05688cu, 0x1f83d9abu, 0x5be0cd19u};
  std::vector<unsigned char> msg(data.begin(), data.end());
  const std::uint64_t bitlen = static_cast<std::uint64_t>(data.size()) * 8u;
  msg.push_back(0x80);
  while (msg.size() % 64 != 56) msg.push_back(0);
  for (int i = 7; i >= 0; --i) msg.push_back(static_cast<unsigned char>((bitlen >> (i * 8)) & 0xffu));
  for (std::size_t off = 0; off < msg.size(); off += 64) {
    std::uint32_t w[64];
    for (std::size_t i = 0; i < 16; ++i) {
      w[i] = (static_cast<std::uint32_t>(msg[off + i * 4]) << 24) |
             (static_cast<std::uint32_t>(msg[off + i * 4 + 1]) << 16) |
             (static_cast<std::uint32_t>(msg[off + i * 4 + 2]) << 8) |
             static_cast<std::uint32_t>(msg[off + i * 4 + 3]);
    }
    for (std::size_t i = 16; i < 64; ++i) {
      const std::uint32_t s0 = ((w[i - 15] >> 7) | (w[i - 15] << 25)) ^
                               ((w[i - 15] >> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >> 3);
      const std::uint32_t s1 = ((w[i - 2] >> 17) | (w[i - 2] << 15)) ^
                               ((w[i - 2] >> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >> 10);
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    std::uint32_t a = h[0], b = h[1], c = h[2], d = h[3];
    std::uint32_t e = h[4], f = h[5], g = h[6], hh = h[7];
    for (std::size_t i = 0; i < 64; ++i) {
      const std::uint32_t S1 = ((e >> 6) | (e << 26)) ^ ((e >> 11) | (e << 21)) ^ ((e >> 25) | (e << 7));
      const std::uint32_t ch = (e & f) ^ ((~e) & g);
      const std::uint32_t temp1 = hh + S1 + ch + k[i] + w[i];
      const std::uint32_t S0 = ((a >> 2) | (a << 30)) ^ ((a >> 13) | (a << 19)) ^ ((a >> 22) | (a << 10));
      const std::uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
      const std::uint32_t temp2 = S0 + maj;
      hh = g; g = f; f = e; e = d + temp1;
      d = c; c = b; b = a; a = temp1 + temp2;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d;
    h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  std::string out;
  char buffer[9];
  for (int i = 0; i < 8; ++i) {
    std::snprintf(buffer, sizeof buffer, "%08x", h[i]);
    out += buffer;
  }
  return out;
}

[[nodiscard]] std::string workspace_data_dir(std::string_view cwd) {
  const char* home = std::getenv("DSH_HOME");
  if (home == nullptr || home[0] == '\0') return resolve_parts({cwd, ".dsh-pi"});
  const std::string resolved_cwd = resolve_path(cwd);
  return resolve_parts({home, "workspaces", sha256_hex(resolved_cwd)});
}

[[nodiscard]] std::string checked_data_path(std::string_view root, std::string_view name,
                                             std::optional<std::string_view> anchor_override = std::nullopt) {
  const std::string file = resolve_parts({root, name});
  const std::string rel = relative_path(root, file);
  const char* home_env = std::getenv("DSH_HOME");
  const std::string anchor = anchor_override.has_value()
      ? resolve_path(*anchor_override)
      : (home_env != nullptr && home_env[0] != '\0' ? resolve_path(home_env) : std::string(root));
  const std::string anchor_rel = relative_path(anchor, root);
  if (rel.empty() || escapes_path(rel) || escapes_path(anchor_rel) || dangerous_name(name)) {
    throw cppan::PortError{"Error", "Path must stay inside the data directory: " + std::string(root)};
  }
  const std::string rel_to_file = relative_path(anchor, file);
  std::vector<std::string> parts;
  std::size_t start = 0;
  while (start <= rel_to_file.size()) {
    const std::size_t slash = rel_to_file.find('/', start);
    const std::string part = slash == std::string::npos ? rel_to_file.substr(start)
                                                        : rel_to_file.substr(start, slash - start);
    if (!part.empty()) parts.push_back(part);
    if (slash == std::string::npos) break;
    start = slash + 1;
  }
  std::string current = anchor;
  for (std::size_t i = 0;; ++i) {
    struct stat info {};
    if (::lstat(current.c_str(), &info) != 0) break;
    if (S_ISLNK(info.st_mode) || (S_ISREG(info.st_mode) && info.st_nlink > 1)) {
      throw cppan::PortError{"Error", "Refusing linked data path: " + current};
    }
    if (!S_ISDIR(info.st_mode) || i == parts.size()) break;
    current.push_back('/');
    current += parts[i];
  }
  return file;
}

[[nodiscard]] std::string workspace_data_path(std::string_view cwd, std::string_view name) {
  return checked_data_path(workspace_data_dir(cwd), name);
}

[[nodiscard]] Json json_numbers(Json value);
[[nodiscard]] Json json_numbers(Json value) {
  if (value.is_integer()) return Json::real(static_cast<double>(value.as_int()));
  if (value.is_array()) {
    Json::Array items;
    for (const Json& item : value.as_array()) items.push_back(json_numbers(item));
    return Json::array(std::move(items));
  }
  if (value.is_object()) {
    Json::Object fields;
    for (const auto& [name, item] : value.as_object()) fields.emplace_back(name, json_numbers(item));
    return Json::object(std::move(fields));
  }
  return value;
}

[[nodiscard]] std::string read_text_file(const std::string& path, bool& missing, bool& failed, std::string& reason) {
  std::error_code ec;
  if (!std::filesystem::exists(path, ec)) { missing = true; return ""; }
  std::ifstream input(path, std::ios::binary);
  if (!input) {
    failed = true;
    reason = std::strerror(errno);
    return "";
  }
  std::ostringstream buffer;
  buffer << input.rdbuf();
  return buffer.str();
}

void write_atomic(const std::string& file, const std::string& content) {
  const std::filesystem::path target(file);
  const std::filesystem::path dir = target.parent_path();
  std::error_code ec;
  std::filesystem::create_directories(dir, ec);
  if (ec) throw cppan::PortError{"Error", ec.message()};
  const std::string temp = (dir / (std::to_string(::getpid()) + "-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count()) + ".tmp")).string();
  {
    std::ofstream output(temp, std::ios::binary | std::ios::trunc);
    if (!output) throw cppan::PortError{"Error", "cannot write " + temp};
    output.write(content.data(), static_cast<std::streamsize>(content.size()));
    if (!output) throw cppan::PortError{"Error", "cannot write " + temp};
  }
  std::filesystem::rename(temp, target, ec);
  if (ec) {
    std::filesystem::remove(temp, ec);
    throw cppan::PortError{"Error", "cannot rename ledger into place"};
  }
}



[[nodiscard]] std::string home_directory() {
  const char* home = std::getenv("HOME");
  if (home != nullptr) {
    std::string value(home);
    const std::size_t start = value.find_first_not_of(" \t\n\r\f\v");
    const std::size_t end = value.find_last_not_of(" \t\n\r\f\v");
    value = start == std::string::npos ? "" : value.substr(start, end - start + 1);
    if (!value.empty()) return value;
  }
  const char* profile = std::getenv("USERPROFILE");
  if (profile != nullptr) {
    std::string value(profile);
    const std::size_t start = value.find_first_not_of(" \t\n\r\f\v");
    const std::size_t end = value.find_last_not_of(" \t\n\r\f\v");
    value = start == std::string::npos ? "" : value.substr(start, end - start + 1);
    if (!value.empty()) return value;
  }
  return "/";
}

[[nodiscard]] std::string dir_name(std::string_view file) {
  const std::size_t slash = file.find_last_of('/');
  if (slash == std::string_view::npos) return ".";
  if (slash == 0) return "/";
  return std::string(file.substr(0, slash));
}

[[nodiscard]] std::string expand_home_path(const std::string& path) {
  if (path == "~") return home_directory();
  if (path.starts_with("~/") || path.starts_with("~\\\\")) {
    return resolve_parts({home_directory(), path.substr(2)});
  }
  return path;
}

[[nodiscard]] std::string store_path(std::string_view scope, std::string_view cwd,
                                     std::string_view path) {
  const char* home_env = std::getenv("DSH_HOME");
  const bool has_dsh_home = home_env != nullptr && home_env[0] != '\0';
  if (!has_dsh_home && !path.empty() && path.front() == '/') {
    const std::string root = dir_name(path);
    return checked_data_path(root, path, root);
  }
  if (scope == "project") return workspace_data_path(cwd, path);
  const std::string home = home_directory();
  return checked_data_path(home, path, home);
}

[[nodiscard]] std::string base_cwd() {
  std::error_code ec;
  const auto exe = std::filesystem::read_symlink("/proc/self/exe", ec);
  if (!ec) {
    const auto root = exe.parent_path().parent_path().parent_path().parent_path();
    if (std::filesystem::exists(root / "prompts", ec) || std::filesystem::exists(root / "providers.json", ec)) return root.string();
  }
  const char* pwd = std::getenv("PWD");
  if (pwd != nullptr && pwd[0] != '\0') {
    auto canonical = std::filesystem::path(pwd).lexically_normal();
    if (!ec) return canonical.string();
    auto absolute = std::filesystem::absolute(pwd, ec);
    if (!ec) return absolute.string();
  }
  return std::filesystem::current_path(ec).string();
}

[[nodiscard]] std::optional<std::string> read_trimmed_text(const std::string& path) {
  std::ifstream input(path, std::ios::binary);
  if (!input) return std::nullopt;
  std::string raw((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
  const std::size_t start = raw.find_first_not_of(" \t\n\r\f\v");
  if (start == std::string::npos) return std::nullopt;
  const std::size_t end = raw.find_last_not_of(" \t\n\r\f\v");
  return raw.substr(start, end - start + 1);
}

[[nodiscard]] std::optional<std::string> read_prompt_template(const std::string& name) {
  const std::string path = resolve_parts({base_cwd(), "prompts", name + ".md"});
  return read_trimmed_text(path);
}

[[nodiscard]] std::string replace_all_text(std::string text, std::string_view needle,
                                           std::string_view value) {
  if (needle.empty()) return text;
  std::size_t at = text.find(needle);
  while (at != std::string::npos) {
    text.replace(at, needle.size(), value);
    at = text.find(needle, at + value.size());
  }
  return text;
}

[[nodiscard]] std::size_t utf16_length(std::string_view text) {
  std::size_t units = 0;
  std::size_t index = 0;
  while (index < text.size()) {
    const unsigned char first = static_cast<unsigned char>(text[index]);
    const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 1;
    if (length == 4) units += 2; else units += 1;
    index += length;
  }
  return units;
}


[[nodiscard]] std::string workspace_data_dir_for(std::string_view cwd, std::optional<std::string_view> dsh_home) {
  std::string home;
  if (dsh_home.has_value()) home = std::string(*dsh_home);
  else { const char* env = std::getenv("DSH_HOME"); home = env != nullptr ? env : ""; }
  if (home.empty()) return resolve_parts({cwd, ".dsh-pi"});
  return resolve_parts({home, "workspaces", sha256_hex(resolve_path(cwd))});
}

[[nodiscard]] std::string workspace_data_path_for(std::string_view cwd, std::string_view name,
                                                  std::optional<std::string_view> dsh_home) {
  const std::string base = workspace_data_dir_for(cwd, dsh_home);
  std::string anchor;
  if (dsh_home.has_value()) anchor = std::string(*dsh_home);
  else { const char* env = std::getenv("DSH_HOME"); anchor = env != nullptr ? env : ""; }
  if (anchor.empty()) anchor = base;
  return checked_data_path(base, name, anchor);
}

[[nodiscard]] std::string expand_home_path_for(const std::string& path, std::optional<std::string_view> home_override) {
  const std::string home = home_override.has_value() ? std::string(*home_override) : home_directory();
  if (path == "~") return home;
  if (path.starts_with("~/") || path.starts_with("~\\")) return resolve_parts({home, path.substr(2)});
  return path;
}

[[nodiscard]] std::string store_path_for(std::string_view scope, std::string_view cwd,
                                         std::string_view path,
                                         std::optional<std::string_view> dsh_home,
                                         std::optional<std::string_view> home_override) {
  std::string dsh;
  if (dsh_home.has_value()) dsh = std::string(*dsh_home);
  else { const char* env = std::getenv("DSH_HOME"); dsh = env != nullptr ? env : ""; }
  if (dsh.empty() && !path.empty() && path.front() == '/') {
    const std::string root = dir_name(path);
    return checked_data_path(root, path, root);
  }
  if (scope == "project") {
    return workspace_data_path_for(cwd, path, dsh_home.has_value() ? dsh_home : std::optional<std::string_view>(dsh));
  }
  const std::string home = home_override.has_value() ? std::string(*home_override) : home_directory();
  return checked_data_path(home, path, home);
}

}  // namespace dshfs
