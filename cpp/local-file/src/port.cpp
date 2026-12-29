// Port of src.terminal.chat.workspace.local-file (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <array>
#include <cerrno>
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <cstdio>
#include <cstdlib>
#include <fcntl.h>
#include <spawn.h>
#include <filesystem>
#include <functional>
#include <optional>
#include <sys/stat.h>
#include <string>
#include <string_view>
#include <sys/wait.h>
#include <unistd.h>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module local_file;
namespace local_file {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] cppan::PortError generic_error(std::string m) { return cppan::PortError{"Error", std::move(m)}; }
[[nodiscard]] bool is_ws(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 || cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 || cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::optional<std::uint32_t> decode_utf8(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const auto first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) return std::nullopt;
  std::uint32_t cp = length == 1 ? first : (first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t off = 1; off < length; ++off) {
    const auto next = static_cast<unsigned char>(text[index + off]);
    if ((next & 0xC0) != 0x80) return std::nullopt;
    cp = (cp << 6) | (next & 0x3F);
  }
  index += length;
  return cp;
}
[[nodiscard]] std::size_t utf16_length(std::string_view text) {
  std::size_t units = 0;
  for (std::size_t index = 0; index < text.size();) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { ++units; ++index; } else { units += *cp > 0xFFFF ? 2 : 1; index = next; }
  }
  return units;
}
[[nodiscard]] std::string trim_ws(std::string_view text) {
  std::size_t start = 0, cursor, end;
  while (start < text.size()) { std::size_t next = start; const auto cp = decode_utf8(text, next); if (!cp.has_value() || !is_ws(*cp)) break; start = next; }
  cursor = start;
  end = start;
  while (cursor < text.size()) { std::size_t next = cursor; const auto cp = decode_utf8(text, next); if (!cp.has_value()) { end = text.size(); break; } if (!is_ws(*cp)) end = next; cursor = next; }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] bool has_control(std::string_view text) {
  for (std::size_t index = 0; index < text.size();) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { if (static_cast<unsigned char>(text[index]) <= 0x1F || static_cast<unsigned char>(text[index]) == 0x7F) return true; ++index; continue; }
    if (*cp <= 0x1F || *cp == 0x7F) return true;
    index = next;
  }
  return false;
}
[[nodiscard]] std::string sha256(std::string_view text) {
  static constexpr std::array<std::uint32_t, 64> k = {
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2};
  std::array<std::uint32_t, 8> h = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
  std::vector<unsigned char> msg(text.begin(), text.end());
  const std::uint64_t bits = static_cast<std::uint64_t>(msg.size()) * 8;
  msg.push_back(0x80);
  while (msg.size() % 64 != 56) msg.push_back(0);
  for (int shift = 56; shift >= 0; shift -= 8) msg.push_back(static_cast<unsigned char>(bits >> shift));
  const auto rotr = [](std::uint32_t x, unsigned n) { return (x >> n) | (x << (32 - n)); };
  for (std::size_t off = 0; off < msg.size(); off += 64) {
    std::array<std::uint32_t, 64> w{};
    for (std::size_t i = 0; i < 16; ++i) {
      const std::size_t at = off + i * 4;
      w[i] = (static_cast<std::uint32_t>(msg[at]) << 24) | (static_cast<std::uint32_t>(msg[at + 1]) << 16) | (static_cast<std::uint32_t>(msg[at + 2]) << 8) | msg[at + 3];
    }
    for (std::size_t i = 16; i < 64; ++i) w[i] = w[i - 16] + (rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3)) + w[i - 7] + (rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10));
    std::uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (std::size_t i = 0; i < 64; ++i) {
      const std::uint32_t t1 = hh + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + k[i] + w[i];
      const std::uint32_t t2 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c));
      hh = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  static constexpr char hex[] = "0123456789abcdef"; std::string out;
  for (const std::uint32_t word : h) for (int nib = 28; nib >= 0; nib -= 4) out.push_back(hex[(word >> nib) & 0xF]);
  return out;
}
[[nodiscard]] std::string env_string(const char* name) { const char* value = std::getenv(name); return value != nullptr ? value : ""; }
[[nodiscard]] std::string base_cwd() {
  std::error_code ec; const char* pwd = std::getenv("PWD");
  if (pwd != nullptr && *pwd != '\0') {
    auto canonical = std::filesystem::path(pwd).lexically_normal(); if (!ec) return canonical.string();
    auto absolute = std::filesystem::absolute(pwd, ec); if (!ec) return absolute.string();
  }
  return std::filesystem::current_path(ec).string();
}
[[nodiscard]] std::string normalize_abs(std::string_view path) {
  std::vector<std::string> parts;
  for (std::size_t start = 0; start <= path.size();) {
    const std::size_t slash = path.find('/', start);
    const std::string seg = slash == std::string_view::npos ? std::string(path.substr(start)) : std::string(path.substr(start, slash - start));
    if (seg == "..") { if (!parts.empty()) parts.pop_back(); }
    else if (!seg.empty() && seg != ".") parts.push_back(seg);
    if (slash == std::string_view::npos) { break; } start = slash + 1;
  }
  std::string out = "/"; for (std::size_t i = 0; i < parts.size(); ++i) { if (i > 0) out += "/"; out += parts[i]; } return out;
}
[[nodiscard]] std::string resolve_args(const std::vector<std::string_view>& args) {
  std::string combined;
  for (auto it = args.rbegin(); it != args.rend(); ++it) {
    combined = combined.empty() ? std::string(*it) : std::string(*it) + "/" + combined;
    if (it->starts_with('/')) return normalize_abs(combined);
  }
  return normalize_abs(base_cwd() + "/" + combined);
}
[[nodiscard]] std::vector<std::string> segments(std::string_view abs) {
  std::vector<std::string> parts;
  for (std::size_t start = 1; start <= abs.size();) {
    const std::size_t slash = abs.find('/', start);
    std::string seg = slash == std::string_view::npos ? std::string(abs.substr(start)) : std::string(abs.substr(start, slash - start));
    if (!seg.empty()) parts.push_back(std::move(seg));
    if (slash == std::string_view::npos) { break; } start = slash + 1;
  }
  return parts;
}
[[nodiscard]] std::string relative_path(std::string_view from, std::string_view to) {
  const auto pa = segments(resolve_args({from})), pb = segments(resolve_args({to}));
  std::size_t common = 0; while (common < pa.size() && common < pb.size() && pa[common] == pb[common]) ++common;
  std::string result;
  for (std::size_t i = common; i < pa.size(); ++i) result += result.empty() ? ".." : "/..";
  for (std::size_t i = common; i < pb.size(); ++i) result += result.empty() ? pb[i] : "/" + pb[i];
  return result;
}
[[nodiscard]] std::string dirname_node(std::string_view path) {
  if (path.empty()) return ".";
  std::size_t end = path.size(); while (end > 1 && path[end - 1] == '/') --end;
  const std::string trimmed(path.substr(0, end));
  const std::size_t slash = trimmed.rfind('/');
  return trimmed == "/" ? "/" : slash == std::string::npos ? "." : slash == 0 ? "/" : trimmed.substr(0, slash);
}
[[nodiscard]] bool escapes(std::string_view p) { return p.starts_with('/') || p == ".." || p.starts_with("../"); }
[[nodiscard]] bool unsafe_name(std::string_view name) {
  if (name == "~" || name.starts_with("~/") || name.starts_with("~\\")) return true;
  for (std::size_t start = 0; start <= name.size();) {
    const std::size_t slash = name.find('/', start);
    if ((slash == std::string_view::npos ? name.substr(start) : name.substr(start, slash - start)) == "..") return true;
    if (slash == std::string_view::npos) { break; } start = slash + 1;
  }
  return false;
}
[[nodiscard]] cppan::Result<std::string> checked_impl(std::string_view root, std::string_view name, const std::string& anchor) {
  const std::string file = resolve_args({root, name});
  const std::string rel = relative_path(root, file);
  if (rel.empty() || escapes(rel) || escapes(relative_path(anchor, root)) || unsafe_name(name))
    return cppan::unexpected(generic_error("Path must stay inside the data directory: " + std::string(root)));
  std::string current = resolve_args({anchor});
  const auto parts = segments(relative_path(current, file));
  for (std::size_t i = 0;; ++i) {
    struct stat info {};
    if (::lstat(current.c_str(), &info) != 0) break;
    if (S_ISLNK(info.st_mode) || (S_ISREG(info.st_mode) && info.st_nlink > 1))
      return cppan::unexpected(generic_error("Refusing linked data path: " + current));
    if (!S_ISDIR(info.st_mode) || i == parts.size()) break;
    current.push_back('/');
    current += parts[i];
  }
  return file;
}
[[nodiscard]] cppan::Result<std::string> checked_default(std::string_view root, std::string_view name) {
  const std::string home = env_string("DSH_HOME");
  return checked_impl(root, name, home.empty() ? std::string(root) : home);
}
[[nodiscard]] std::string dsh_home_value(const Json& value) {
  if (value.is_string()) return value.as_string();
  if (value.is_null()) return "";
  if (value.is_object() && value.find("$opaque") != nullptr) return env_string("DSH_HOME");
  return env_string("DSH_HOME");
}
[[nodiscard]] std::string workspace_data_dir(std::string_view cwd, const std::string& home) {
  const std::string resolved = resolve_args({cwd});
  if (home.empty()) return resolve_args({resolved, ".dsh-pi"});
  return resolve_args({home, "workspaces", sha256(resolved)});
}
[[nodiscard]] bool has_extension(std::string_view name) {
  const std::size_t dot = name.rfind('.');
  if (dot == std::string_view::npos || dot + 1 >= name.size()) return false;
  for (std::size_t i = dot + 1; i < name.size(); ++i) {
    const char ch = name[i];
    if (!((ch >= '0' && ch <= '9') || (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z'))) return false;
  }
  return true;
}
[[nodiscard]] bool ends_md_ci(std::string_view name) {
  if (name.size() < 3) return false;
  const auto lower = [](char ch) { return ch >= 'A' && ch <= 'Z' ? static_cast<char>(ch - 'A' + 'a') : ch; };
  return lower(name[name.size() - 3]) == '.' && lower(name[name.size() - 2]) == 'm' && lower(name[name.size() - 1]) == 'd';
}
[[nodiscard]] std::string errno_name(int value) {
  switch (value) {
    case ENOENT: return "ENOENT"; case EACCES: return "EACCES"; case ENOTDIR: return "ENOTDIR";
    case ENOEXEC: return "ENOEXEC"; case E2BIG: return "E2BIG"; case EMFILE: return "EMFILE";
    case ENFILE: return "ENFILE"; case EIO: return "EIO"; case EPERM: return "EPERM";
    default: return std::to_string(value);
  }
}
struct EditorCommand { std::string command; std::vector<std::string> args; };
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] Json encode_editor(const std::optional<EditorCommand>& editor) {
  if (!editor.has_value()) return opaque_undefined();
  Json::Array args;
  for (const std::string& arg : editor->args) args.push_back(Json::string(arg));
  return Json::object({{"command", Json::string(editor->command)}, {"args", Json::array(std::move(args))}});
}
[[nodiscard]] cppan::Result<std::optional<EditorCommand>> parse_editor_value(const Json* value) {
  if (value == nullptr) return std::optional<EditorCommand>{};
  if (value->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  std::vector<std::string> pieces;
  bool string_input = value->is_string();
  if (string_input) pieces.push_back(value->as_string());
  else if (value->is_array()) {
    for (const Json& item : value->as_array()) pieces.push_back(item.is_string() ? item.as_string() : "");
  } else return std::optional<EditorCommand>{};
  std::vector<std::string> args;
  std::string current;
  char quote = 0;
  bool started = false;
  for (const std::string& piece : pieces) {
    for (std::size_t index = 0; index < piece.size();) {
      std::size_t next = index;
      const auto cp = decode_utf8(piece, next);
      const std::size_t width = cp.has_value() ? next - index : 1;
      if (quote != 0) {
        if (cp.has_value() && *cp == static_cast<std::uint32_t>(static_cast<unsigned char>(quote))) quote = 0;
        else current.append(piece, index, width);
        index = next; continue;
      }
      if (cp.has_value() && *cp == 0x22) { quote = '"'; started = true; index = next; continue; }
      if (cp.has_value() && *cp == 0x27) { quote = '\''; started = true; index = next; continue; }
      if (cp.has_value() && *cp == 0x5C && index + 1 < piece.size()) {
        index += 1; std::size_t esc = index; const auto esc_cp = decode_utf8(piece, esc);
        const std::size_t esc_width = esc_cp.has_value() ? esc - index : 1;
        current.append(piece, index, esc_width); index += esc_width; started = true; continue;
      }
      if (cp.has_value() && is_ws(*cp)) {
        if (started) args.push_back(current);
        current.clear(); started = false; index = next; continue;
      }
      if (!cp.has_value()) { current.push_back(piece[index]); ++index; started = true; continue; }
      current.append(piece, index, width); started = true; index = next;
    }
  }
  if (started) args.push_back(current);
  if (args.empty() || args[0].empty()) return std::optional<EditorCommand>{};
  EditorCommand result; result.command = args[0];
  result.args.assign(args.begin() + 1, args.end());
  return result;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> localRoot(std::string_view cwd, const cppan::Json& dshHome) {
  return workspace_data_dir(cwd, dsh_home_value(dshHome));
}
[[nodiscard]] cppan::Result<cppan::Json> resolveLocalTarget(std::string_view root, std::string_view rawName, std::string_view anchor) {
  const std::string name = trim_ws(rawName);
  if (name.empty()) return Json::object({{"error", Json::string("Name a file, for example /local notes.")}});
  if (utf16_length(name) > 200) return Json::object({{"error", Json::string("File name is longer than 200 characters.")}});
  if (has_control(name)) return Json::object({{"error", Json::string("File name contains control characters.")}});
  if (!name.empty() && name.front() == '/') return Json::object({{"error", Json::string("Name a workspace data file, not an absolute path.")}});
  const std::string with_extension = has_extension(name) ? name : name + ".md";
  const auto checked = checked_impl(root, with_extension, std::string(anchor));
  if (!checked.has_value()) return Json::object({{"error", Json::string(checked.error().message)}});
  const std::string relative = relative_path(root, *checked);
  return Json::object({{"target", Json::object({{"path", Json::string(*checked)}, {"name", Json::string(relative)}})}});
}
[[nodiscard]] cppan::Result<std::vector<std::string>> listLocalFiles(std::string_view root, std::string_view anchor) {
  const std::string root_text(root);
  const std::string anchor_text(anchor);
  std::vector<std::string> files;
  const std::function<void(const std::string&)> walk = [&](const std::string& directory) -> void {
    const auto checked = checked_impl(dirname_node(root_text), directory, anchor_text);
    if (!checked.has_value()) return;
    std::error_code ec;
    std::filesystem::directory_iterator iterator(*checked, ec);
    if (ec) return;
    const std::filesystem::directory_iterator end;
    for (; iterator != end; iterator.increment(ec)) {
      if (ec) return;
      if (files.size() >= 200) return;
      const auto entry_name = iterator->path().filename().string();
      if (entry_name == "exports" || entry_name == "node_modules" || entry_name == ".git") continue;
      std::error_code status_ec;
      const auto status = iterator->symlink_status(status_ec);
      if (status_ec) continue;
      const std::string path = directory + (directory.empty() || directory.back() == '/' ? "" : "/") + entry_name;
      if (std::filesystem::is_directory(status)) { walk(path); continue; }
      if (!std::filesystem::is_regular_file(status) || !ends_md_ci(entry_name)) continue;
      files.push_back(relative_path(root_text, path));
    }
  };
  walk(root_text);
  std::sort(files.begin(), files.end());
  return files;
}
[[nodiscard]] cppan::Result<cppan::Json> createLocalFile(std::string_view path, std::string_view anchor) {
  const std::string path_text(path);
  const auto checked = checked_impl(dirname_node(path_text), path_text, std::string(anchor));
  if (!checked.has_value()) return cppan::unexpected(checked.error());
  const std::filesystem::path target(*checked);
  std::error_code ec;
  std::filesystem::create_directories(target.parent_path(), ec);
  if (ec) return cppan::unexpected(generic_error(ec.message()));
  if (!std::filesystem::exists(target, ec)) {
    const int fd = ::open(target.c_str(), O_WRONLY | O_CREAT | O_EXCL, 0600);
    if (fd >= 0) ::close(fd);
  }
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<cppan::Json> parseEditorCommand(const cppan::Json& value) {
  const auto parsed = parse_editor_value(&value);
  if (!parsed.has_value()) return cppan::unexpected(parsed.error());
  return encode_editor(*parsed);
}
[[nodiscard]] cppan::Result<cppan::Json> editorCommandFromEnv(const cppan::Json& env) {
  if (env.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'VISUAL')"));
  const auto lookup = [&](const char* key) -> const Json* {
    return env.is_object() ? env.find(key) : nullptr;
  };
  const auto visual = parse_editor_value(lookup("VISUAL"));
  if (!visual.has_value()) return cppan::unexpected(visual.error());
  if (visual->has_value()) return encode_editor(*visual);
  const auto editor = parse_editor_value(lookup("EDITOR"));
  if (!editor.has_value()) return cppan::unexpected(editor.error());
  return encode_editor(*editor);
}
[[nodiscard]] cppan::Result<cppan::Json> runEditor(const cppan::Json& editor, std::string_view path) {
  if (editor.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'args')"));
  const Json* args_field = editor.is_object() ? editor.find("args") : nullptr;
  if (args_field == nullptr || !args_field->is_array())
    return cppan::unexpected(type_error("editor.args is not iterable"));
  std::vector<std::string> owned_args;
  for (const Json& arg : args_field->as_array()) owned_args.push_back(arg.is_string() ? arg.as_string() : "");
  owned_args.push_back(std::string(path));
  const Json* command_field = editor.find("command");
  const std::string command = command_field != nullptr && command_field->is_string() ? command_field->as_string() : "";
  std::vector<char*> argv;
  argv.push_back(const_cast<char*>(command.c_str()));
  for (std::string& arg : owned_args) argv.push_back(const_cast<char*>(arg.c_str()));
  argv.push_back(nullptr);
  pid_t pid = 0;
  const int failure = command.find('/') != std::string::npos
      ? ::posix_spawn(&pid, command.c_str(), nullptr, nullptr, argv.data(), ::environ)
      : ::posix_spawnp(&pid, command.c_str(), nullptr, nullptr, argv.data(), ::environ);
  if (failure != 0) {
    const std::string message = "spawnSync " + command + " " + errno_name(failure);
    return Json::object({{"status", Json::null()}, {"error", Json::string(message)}});
  }
  int status = 0;
  (void)::waitpid(pid, &status, 0);
  if (WIFEXITED(status)) return Json::object({{"status", Json::real(static_cast<double>(WEXITSTATUS(status)))}});
  return Json::object({{"status", Json::null()}});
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
void hash_text_value(std::string_view text, std::uint64_t& hash) {
  const std::uint64_t part = std::hash<std::string_view>{}(text);
  hash ^= part + 0x9e3779b97f4a7c15ULL + (hash << 6) + (hash >> 2);
}
[[nodiscard]] std::string_view localRootFast(std::string_view cwd, const cppan::Json& dshHome) {
  static thread_local std::string storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_text_value(cwd, hash); hash_json_value(dshHome, hash);
  if (cached && cached_hash == hash) return storage;
  auto built = localRoot(cwd, dshHome); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return storage;
}
[[nodiscard]] const cppan::Json* resolveLocalTargetFast(std::string_view root, std::string_view rawName, std::string_view anchor) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_text_value(root, hash); hash_text_value(rawName, hash); hash_text_value(anchor, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = resolveLocalTarget(root, rawName, anchor); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] const std::vector<std::string>* listLocalFilesFast(std::string_view root, std::string_view anchor) {
  static thread_local std::vector<std::string> storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_text_value(root, hash); hash_text_value(anchor, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = listLocalFiles(root, anchor); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] const cppan::Json* createLocalFileFast(std::string_view path, std::string_view anchor) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached = 0; static thread_local bool valid = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_text_value(path, hash); hash_text_value(anchor, hash);
  if (valid && cached == hash) return &storage;
  auto built = createLocalFile(path, anchor); if (!built.has_value()) throw built.error(); storage = std::move(*built); cached = hash; valid = true; return &storage;
}
[[nodiscard]] const cppan::Json* parseEditorCommandFast(const cppan::Json& value) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_json_value(value, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = parseEditorCommand(value); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] const cppan::Json* editorCommandFromEnvFast(const cppan::Json& env) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_json_value(env, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = editorCommandFromEnv(env); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] const cppan::Json* runEditorFast(const cppan::Json& editor, std::string_view path) {
  static thread_local cppan::Json storage;
  if (editor.is_object()) {
    const cppan::Json* args = editor.find("args"); const cppan::Json* command = editor.find("command");
    if (args != nullptr && args->is_array() && args->as_array().empty() && command != nullptr && command->is_string()) {
      const std::string& cmd = command->as_string();
      const std::string path_text(path);
      char* argv[3] = {const_cast<char*>(cmd.c_str()), const_cast<char*>(path_text.c_str()), nullptr};
      pid_t pid = 0;
      const int failure = cmd.find('/') != std::string::npos
          ? ::posix_spawn(&pid, cmd.c_str(), nullptr, nullptr, argv, ::environ)
          : ::posix_spawnp(&pid, cmd.c_str(), nullptr, nullptr, argv, ::environ);
      if (failure == 0) {
        int status = 0; (void)::waitpid(pid, &status, 0);
        storage = WIFEXITED(status) ? cppan::Json::object({{"status", cppan::Json::real(static_cast<double>(WEXITSTATUS(status)))}})
                                    : cppan::Json::object({{"status", cppan::Json::null()}});
        return &storage;
      }
    }
  }
  auto built = runEditor(editor, path); if (!built.has_value()) throw built.error(); storage = std::move(*built); return &storage;
}
}  // namespace local_file
