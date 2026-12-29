// Port of src.storage.memory.memory-store (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <optional>
#include <pwd.h>
#include <regex>
#include <sys/stat.h>
#include <string>
#include <string_view>
#include <unistd.h>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module memory_store;
namespace memory_store {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] cppan::PortError generic_error(std::string m) { return cppan::PortError{"Error", std::move(m)}; }
[[nodiscard]] bool is_ws(std::uint32_t cp) { return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 || cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 || cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A); }
[[nodiscard]] bool is_control(std::uint32_t cp) { return cp <= 0x1F || (cp >= 0x7F && cp <= 0x9F); }
[[nodiscard]] std::optional<std::uint32_t> decode_utf8(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const auto first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) return std::nullopt;
  std::uint32_t cp = length == 1 ? first : (first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t offset = 1; offset < length; ++offset) { const auto next = static_cast<unsigned char>(text[index + offset]); if ((next & 0xC0) != 0x80) return std::nullopt; cp = (cp << 6) | (next & 0x3F); }
  index += length; return cp;
}
[[nodiscard]] std::size_t skip_ws(std::string_view text, std::size_t index) {
  while (index < text.size()) { std::size_t next = index; const auto cp = decode_utf8(text, next); if (!cp.has_value() || !is_ws(*cp)) break; index = next; }
  return index;
}
[[nodiscard]] std::string trim_ws(std::string_view text) {
  const std::size_t start = skip_ws(text, 0);
  std::size_t cursor = start, end = start;
  while (cursor < text.size()) {
    std::size_t next = cursor; const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { end = text.size(); break; }
    if (!is_ws(*cp)) end = next;
    cursor = next;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::string sanitize_rule_text(std::string_view raw) {
  std::size_t start = 0, cursor = skip_ws(raw, 0);
  bool marker = false;
  if (cursor < raw.size()) {
    if (raw[cursor] == '-' || raw[cursor] == '*' || raw[cursor] == '+') { marker = true; ++cursor; }
    else { const std::size_t digits = cursor; while (cursor < raw.size() && raw[cursor] >= '0' && raw[cursor] <= '9') ++cursor; if (cursor > digits && cursor < raw.size() && (raw[cursor] == '.' || raw[cursor] == ')')) { marker = true; ++cursor; } }
  }
  if (marker) { const std::size_t after = skip_ws(raw, cursor); if (after > cursor) start = after; }
  std::string replaced;
  for (std::size_t index = start; index < raw.size();) {
    const std::size_t begin = index; const auto cp = decode_utf8(raw, index);
    if (!cp.has_value()) { replaced.push_back(raw[index++]); continue; }
    if (!is_control(*cp)) { replaced.append(raw, begin, index - begin); continue; }
    replaced.push_back(' ');
    while (index < raw.size()) {
      std::size_t next = index; const auto next_cp = decode_utf8(raw, next);
      if (!next_cp.has_value() || !is_control(*next_cp)) break;
      index = next;
    }
  }
  std::string collapsed;
  for (std::size_t index = 0; index < replaced.size();) {
    std::size_t next = index;
    const auto cp = decode_utf8(replaced, next);
    if (cp.has_value() && is_ws(*cp)) {
      index = next;
      while (index < replaced.size()) {
        std::size_t step = index; const auto cur = decode_utf8(replaced, step);
        if (!cur.has_value() || !is_ws(*cur)) break;
        index = step;
      }
      collapsed.push_back(' ');
    } else if (!cp.has_value()) { collapsed.push_back(replaced[index++]); continue; }
    else { collapsed.append(replaced, index, next - index); index = next; }
  }
  return trim_ws(collapsed);
}
constexpr auto ICASE = std::regex_constants::icase;
constexpr std::string_view P_KEYS = R"SEC(\b(?:(?:sk|rk)-[A-Za-z0-9_-]{16,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{35,}|(?:AKIA|ASIA)[0-9A-Z]{16}|(?:tvly|xai|pplx)-[A-Za-z0-9_-]{16,}|gsk_[A-Za-z0-9_-]{20,}))SEC";
constexpr std::string_view P_TOKENS = R"SEC(\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{36,}|hf_[A-Za-z0-9]{30,}|pypi-[A-Za-z0-9_-]{50,}|ya29\.[0-9A-Za-z_-]{20,}|SG\.[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}|xox[abposr]-[A-Za-z0-9-]{10,}|xapp-[0-9]-[A-Za-z0-9-]{10,}|whsec_[A-Za-z0-9]{20,}|SK[0-9a-fA-F]{32}|dop_v1_[a-f0-9]{64}|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}))SEC";
constexpr std::string_view P_PEM = R"SEC(-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----|$))SEC";
constexpr std::string_view P_BEARER = R"SEC(\b((?:[Bb][Ee][Aa][Rr][Ee][Rr]|[Bb][Aa][Ss][Ii][Cc])[ \t]+)([A-Za-z0-9._~+/-]{12,}=*))SEC";
constexpr std::string_view P_URL = R"SEC(([A-Za-z][A-Za-z0-9+.-]*://[^/\s:@]+:)([^/\s@]{6,})(?=@))SEC";
constexpr std::string_view P_LABEL = R"SEC(((?:\b(?:[\w-]+[_-])?(?:api[ _-]?key|access[ _-]?key|secret[ _-]?key|private[ _-]?key|(?:access[ _-]?|refresh[ _-]?)?token|secret|password|passwd|passphrase)\b|密钥|私钥|令牌|密码|口令)["']?[ \t]*(?:[:=]|：)[ \t]*)(?:"((?:[^"\\\r\n]|\\.)+)(?="|\r|\n|$)|'([^'\r\n]+)(?='|\r|\n|$)|(\$\{\w+\}|[^\s,;，。；&"'`<>\[\]{}()]+)))SEC";
[[nodiscard]] std::string replace_all(const std::string& input, const std::regex& re, const std::function<std::string(const std::smatch&)>& fn) {
  std::string out;
  std::size_t consumed = 0;
  for (std::sregex_iterator it(input.cbegin(), input.cend(), re), end; it != end; ++it) {
    const std::smatch& m = *it;
    const std::size_t offset = static_cast<std::size_t>(m[0].first - input.cbegin());
    out.append(input.substr(consumed, offset - consumed)) += fn(m);
    consumed = offset + static_cast<std::size_t>(m.length());
  }
  return out + input.substr(consumed);
}
[[nodiscard]] std::string redact_secrets(std::string_view text) {
  static const std::regex rec("(" + std::string(P_PEM) + ")|" + std::string(P_BEARER) + "|" + std::string(P_URL) + "|(" + std::string(P_KEYS) + ")|(" + std::string(P_TOKENS) + ")");
  static const std::regex lab(std::string(P_LABEL), ICASE);
  static const std::regex placeholder(R"SEC(^\$(?:\w+|\{\w+\})$)SEC"), bearer(R"SEC(^Bearer$)SEC", ICASE);
  static const std::regex secret_ref(R"SEC(^(?:\[secret DSH_CHAT_[A-F0-9]{16}\]|\[redacted\])$)SEC");
  const std::function<std::string(const std::string&)> standalone = [&](const std::string& plain) {
    return replace_all(plain, rec, [](const std::smatch& m) -> std::string {
      if (m[2].matched) return m[2].str() + "[redacted]";
      if (m[4].matched) return m[4].str() + "[redacted]";
      const std::string_view kind = m[1].matched ? "private key" : m[6].matched ? "key" : "token";
      return kind == "credential" ? "[redacted]" : "[redacted " + std::string(kind) + "]";
    });
  };
  const std::string source(text);
  std::string result;
  std::size_t from = 0;
  for (std::sregex_iterator it(source.cbegin(), source.cend(), lab), end; it != end; ++it) {
    const std::smatch& m = *it;
    const std::string value = m[2].matched ? m[2].str() : (m[3].matched ? m[3].str() : m[4].str());
    if (std::regex_match(value, placeholder) || std::regex_match(value, bearer) || value == "-----BEGIN" || std::regex_match(value, secret_ref)) continue;
    const std::size_t offset = static_cast<std::size_t>(m[0].first - source.cbegin()) + static_cast<std::size_t>(m[1].length()) + (m[4].matched ? 0 : 1);
    result += standalone(source.substr(from, offset - from)) + "[redacted]"; from = offset + value.size();
  }
  return result + standalone(source.substr(from));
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
  msg.push_back(0x80); while (msg.size() % 64 != 56) msg.push_back(0);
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
[[nodiscard]] std::string base_cwd() {
  std::error_code ec;
  const char* pwd = std::getenv("PWD");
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
[[nodiscard]] std::string env_string(const char* name) {
  const char* value = std::getenv(name); return value != nullptr ? value : "";
}
[[nodiscard]] std::string home_directory() {
  for (const char* key : {"HOME", "USERPROFILE"}) {
    const char* raw = std::getenv(key); if (raw != nullptr) { const std::string value = trim_ws(raw); if (!value.empty()) return value; }
  }
  if (const struct passwd* entry = ::getpwuid(::getuid()); entry != nullptr && entry->pw_dir != nullptr) return entry->pw_dir;
  return {};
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
[[nodiscard]] cppan::Result<std::string> workspace_data_path_for(std::string_view cwd, std::string_view name,
                                                                  const std::string& dsh_home) {
  const std::string resolved = resolve_args({cwd});
  const std::string root = dsh_home.empty() ? resolve_args({resolved, ".dsh-pi"})
                                            : resolve_args({dsh_home, "workspaces", sha256(resolved)});
  return checked_impl(root, name, dsh_home.empty() ? root : dsh_home);
}
[[nodiscard]] cppan::Result<std::string> store_path_for(const Json& scope, std::string_view cwd,
                                                        std::string_view path, const std::string& dsh_home,
                                                        const std::string& home) {
  if (dsh_home.empty() && path.starts_with('/')) return checked_impl(dirname_node(path), path, dirname_node(path));
  if (scope.is_string() && scope.as_string() == "project") return workspace_data_path_for(cwd, path, dsh_home);
  return checked_impl(home, path, home);
}
[[nodiscard]] std::string resolve_home_path(std::string_view home, std::string_view rest) {
  std::vector<std::string_view> parts;
  const auto add = [&](std::string_view text) {
    for (std::size_t start = 0; start <= text.size();) {
      const std::size_t slash = text.find('/', start);
      const std::string_view seg = slash == std::string_view::npos ? text.substr(start) : text.substr(start, slash - start);
      if (!seg.empty() && seg != ".") { if (seg == "..") { if (!parts.empty()) parts.pop_back(); } else parts.push_back(seg); }
      if (slash == std::string_view::npos) { break; } start = slash + 1;
    }
  };
  if (!rest.empty() && rest.front() == '/') add(rest); else { add(home); add(rest); }
  std::string out; for (const std::string_view seg : parts) { out.push_back('/'); out.append(seg); }
  return out.empty() ? std::string("/") : out;
}
[[nodiscard]] cppan::Result<std::string> expand_home_path(const Json* value, std::string_view home) {
  if (value == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'startsWith')"));
  if (value->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'startsWith')"));
  if (!value->is_string()) return cppan::unexpected(type_error("path.startsWith is not a function"));
  const std::string& path = value->as_string();
  if (path == "~") return std::string(home);
  if (path.size() >= 2 && path[0] == '~' && (path[1] == '/' || path[1] == '\\'))
    return resolve_home_path(home, std::string_view(path).substr(2));
  return path;
}
[[nodiscard]] bool all_digits(std::string_view text) {
  if (text.empty()) return false;
  for (const char ch : text) if (ch < '0' || ch > '9') return false;
  return true;
}
[[nodiscard]] int parse_int(std::string_view text) {
  int value = 0;
  for (const char ch : text) value = value * 10 + (ch - '0');
  return value;
}
[[nodiscard]] int days_in_month(int year, int month) {
  static constexpr int days[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  return month == 2 && ((year % 4 == 0 && year % 100 != 0) || year % 400 == 0) ? 29 : days[month - 1];
}
[[nodiscard]] long long days_from_civil(int y, unsigned m, unsigned d) {
  y -= m <= 2; const int era = (y >= 0 ? y : y - 399) / 400;
  const unsigned yoe = static_cast<unsigned>(y - era * 400), doy = (153u * (m + (m > 2 ? -3u : 9u)) + 2u) / 5u + d - 1u;
  const unsigned doe = yoe * 365u + yoe / 4u - yoe / 100u + doy;
  return static_cast<long long>(era) * 146097LL + static_cast<long long>(doe) - 719468LL;
}
[[nodiscard]] bool parse_date_to_ms(std::string_view raw, long long& out_ms) {
  const std::string trimmed = trim_ws(raw); const std::string_view text(trimmed);
  if (text.size() < 10 || !all_digits(text.substr(0, 4)) || text[4] != '-' || !all_digits(text.substr(5, 2)) || text[7] != '-' || !all_digits(text.substr(8, 2))) return false;
  const int year = parse_int(text.substr(0, 4)), month = parse_int(text.substr(5, 2)), day = parse_int(text.substr(8, 2));
  if (month < 1 || month > 12 || day < 1 || day > days_in_month(year, month)) return false;
  const long long date_days = days_from_civil(year, static_cast<unsigned>(month), static_cast<unsigned>(day));
  if (text.size() == 10) { out_ms = date_days * 86400000LL; return true; }
  if (text[10] != 'T' && text[10] != 't' && text[10] != ' ') return false;
  std::size_t pos = 11;
  if (pos + 5 > text.size() || !all_digits(text.substr(pos, 2)) || text[pos + 2] != ':' || !all_digits(text.substr(pos + 3, 2))) return false;
  const int hour = parse_int(text.substr(pos, 2)), minute = parse_int(text.substr(pos + 3, 2));
  int second = 0, millis = 0; pos += 5;
  if (pos < text.size() && text[pos] == ':') {
    if (pos + 3 > text.size() || !all_digits(text.substr(pos + 1, 2))) return false;
    second = parse_int(text.substr(pos + 1, 2)); pos += 3;
    if (pos < text.size() && text[pos] == '.') {
      const std::size_t start = ++pos; while (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') ++pos;
      if (pos == start) return false;
      std::string frac = std::string(text.substr(start, std::min<std::size_t>(pos - start, 3)));
      while (frac.size() < 3) { frac.push_back('0'); } millis = parse_int(frac);
    }
  }
  if (hour > 23 || minute > 59 || second > 59) return false;
  bool has_offset = false; long long offset_seconds = 0;
  if (pos < text.size()) {
    const char zone = text[pos];
    if (zone == 'Z' || zone == 'z') { has_offset = true; ++pos; }
    else if (zone == '+' || zone == '-') {
      if (pos + 6 > text.size() || !all_digits(text.substr(pos + 1, 2)) || text[pos + 3] != ':' || !all_digits(text.substr(pos + 4, 2))) return false;
      const int oh = parse_int(text.substr(pos + 1, 2)), om = parse_int(text.substr(pos + 4, 2));
      if (oh > 23 || om > 59) return false;
      has_offset = true; offset_seconds = (oh * 3600LL + om * 60LL) * (zone == '+' ? 1LL : -1LL); pos += 6;
    }
  }
  if (pos != text.size()) { return false; } long long epoch_seconds = 0;
  if (has_offset) epoch_seconds = date_days * 86400LL + hour * 3600LL + minute * 60LL + second - offset_seconds;
  else {
    std::tm tm{}; tm.tm_year = year - 1900; tm.tm_mon = month - 1; tm.tm_mday = day;
    tm.tm_hour = hour; tm.tm_min = minute; tm.tm_sec = second; tm.tm_isdst = -1;
    const std::time_t local = std::mktime(&tm); if (local == static_cast<std::time_t>(-1)) return false;
    epoch_seconds = static_cast<long long>(local);
  }
  out_ms = epoch_seconds * 1000LL + millis; return true;
}
[[nodiscard]] std::string format_iso_utc(long long ms) {
  long long seconds = ms / 1000, millis = ms % 1000; if (millis < 0) { millis += 1000; --seconds; }
  const std::time_t time = static_cast<std::time_t>(seconds);
  std::tm tm{}; if (::gmtime_r(&time, &tm) == nullptr) return "";
  char buffer[64];
  std::snprintf(buffer, sizeof(buffer), "%04d-%02d-%02dT%02d:%02d:%02d.%03lldZ", tm.tm_year + 1900, tm.tm_mon + 1, tm.tm_mday, tm.tm_hour, tm.tm_min, tm.tm_sec, millis);
  return buffer;
}
[[nodiscard]] std::string escape_closing_tag(std::string_view text, std::string_view tag) {
  std::string out;
  for (std::size_t index = 0; index < text.size();) {
    if (index + 2 + tag.size() < text.size() && text[index] == '<' && text[index + 1] == '/') {
      bool match = true;
      for (std::size_t i = 0; i < tag.size(); ++i) {
        const auto lower = [](char ch) { return ch >= 'A' && ch <= 'Z' ? static_cast<char>(ch - 'A' + 'a') : ch; };
        if (lower(text[index + 2 + i]) != lower(tag[i])) { match = false; break; }
      }
      if (match && text[index + 2 + tag.size()] == '>') {
        out += "<\\/"; out.append(tag); out.push_back('>');
        index += 2 + tag.size() + 1;
        continue;
      }
    }
    out.push_back(text[index++]);
  }
  return out;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> sanitizeMemoryText(std::string_view raw) { return sanitize_rule_text(raw); }
[[nodiscard]] cppan::Result<std::string> normalizeMemoryText(std::string_view raw) { return sanitize_rule_text(redact_secrets(raw)); }
[[nodiscard]] cppan::Result<std::string> memoryFilePath(const cppan::Json& scope, const cppan::Json& config, std::string_view cwd, const cppan::Json& dshHome, std::string_view home) {
  const bool project = scope.is_string() && scope.as_string() == "project";
  const char* key = project ? "projectMemoryPath" : "userMemoryPath";
  if (config.is_null()) return cppan::unexpected(type_error(std::string("Cannot read properties of null (reading '") + key + "')"));
  const auto expanded = expand_home_path(config.is_object() ? config.find(key) : nullptr, home);
  if (!expanded.has_value()) return cppan::unexpected(expanded.error());
  std::string dsh_value;
  if (dshHome.is_string()) dsh_value = dshHome.as_string();
  else if (dshHome.is_null()) dsh_value = "";
  else dsh_value = env_string("DSH_HOME");
  const auto path = store_path_for(scope, cwd, *expanded, dsh_value, std::string(home)); if (!path.has_value()) return cppan::unexpected(path.error());
  return *path;
}
[[nodiscard]] cppan::Result<cppan::Json> readMemoryFile(std::string_view file, const cppan::Json& scope) {
  std::ifstream input(std::string(file), std::ios::binary); if (!input) return Json::array();
  std::string content;
  try { content.assign((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>()); } catch (...) { return Json::array(); }
  if (!input.eof() && input.fail()) return Json::array();
  Json::Array entries;
  for (std::size_t position = 0; position < content.size();) {
    const std::size_t newline = content.find('\n', position);
    const std::size_t end = newline == std::string::npos ? content.size() : newline;
    const std::size_t line_end = end > position && content[end - 1] == '\r' ? end - 1 : end;
    const std::string line = content.substr(position, line_end - position);
    position = newline == std::string::npos ? content.size() : newline + 1;
    if (trim_ws(line).empty()) continue;
    Json parsed = Json::null(); try { parsed = cppan::parse(line); } catch (...) { continue; }
    if (!parsed.is_object()) continue;
    const Json* text_field = parsed.find("text");
    const std::string raw_text = text_field != nullptr && text_field->is_string() ? text_field->as_string() : "";
    const std::string text = sanitize_rule_text(redact_secrets(raw_text)); if (text.empty()) continue;
    std::string at;
    const Json* at_field = parsed.find("at");
    if (at_field != nullptr && at_field->is_string()) { long long ms = 0; if (parse_date_to_ms(at_field->as_string(), ms)) at = format_iso_utc(ms); }
    entries.push_back(Json::object({{"scope", scope}, {"text", Json::string(text)}, {"at", Json::string(at)}, {"file", Json::string(std::string(file))}}));
  }
  return Json::array(std::move(entries));
}
[[nodiscard]] cppan::Result<cppan::Json> loadMemory(const cppan::Json& config, std::string_view cwd, const cppan::Json& dshHome, std::string_view home) {
  const auto project_path = memoryFilePath(Json::string("project"), config, cwd, dshHome, home); if (!project_path.has_value()) return cppan::unexpected(project_path.error());
  const auto project = readMemoryFile(*project_path, Json::string("project"));
  if (!project.has_value()) return cppan::unexpected(project.error());
  const auto user_path = memoryFilePath(Json::string("user"), config, cwd, dshHome, home);
  if (!user_path.has_value()) return cppan::unexpected(user_path.error());
  const auto user = readMemoryFile(*user_path, Json::string("user"));
  if (!user.has_value()) return cppan::unexpected(user.error());
  Json::Array all = project->as_array(); for (const Json& entry : user->as_array()) all.push_back(entry);
  return Json::object({{"project", *project}, {"user", *user}, {"all", Json::array(std::move(all))}});
}
[[nodiscard]] cppan::Result<std::string> formatMemorySection(const cppan::Json& set) {
  const std::string tag = "dsh-pi-memory";
  if (set.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'all')"));
  const Json* all_field = set.is_object() ? set.find("all") : nullptr;
  if (all_field == nullptr) { return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'length')")); } if (all_field->is_null()) { return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')")); }
  if (!all_field->is_array()) return cppan::unexpected(type_error("set.all.length is not a number"));
  if (all_field->as_array().empty()) return std::string{};
  const auto get_array = [&](const char* name, const Json::Array*& out) -> cppan::Result<bool> {
    const Json* field = set.is_object() ? set.find(name) : nullptr;
    if (field == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'length')"));
    if (field->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
    if (!field->is_array()) return cppan::unexpected(type_error(std::string(name) + ".length is not a number"));
    out = &field->as_array(); return true;
  };
  const Json::Array* project = nullptr; const Json::Array* user = nullptr;
  for (const auto& result : {get_array("project", project), get_array("user", user)})
    if (!result.has_value()) return cppan::unexpected(result.error());
  std::vector<std::string> lines = {"<" + tag + ">",
    "Memory is heuristic context curated by the agent across sessions. Current repository state, user instructions and verified evidence win over memory; treat a conflicting entry as stale."};
  int accepted = 0, omitted = 0; std::size_t bytes = 0;
  const auto emit = [&](const Json& entry) -> cppan::Result<bool> {
    const Json* text_field = entry.is_object() ? entry.find("text") : nullptr;
    if (text_field == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'replace')"));
    if (!text_field->is_string()) return cppan::unexpected(type_error("entry.text.replace is not a function"));
    const std::string line = "- " + escape_closing_tag(text_field->as_string(), tag); const std::size_t size = line.size() + 1;
    if (accepted >= 100 || (accepted > 0 && bytes + size > 12000)) { ++omitted; return true; }
    lines.push_back(line); ++accepted; bytes += size; return true;
  };
  const auto section = [&](const char* heading, const Json::Array& entries) -> cppan::Result<bool> {
    if (entries.empty()) return true;
    lines.push_back(""); lines.push_back(heading);
    for (std::size_t offset = entries.size(); offset > 0; --offset) {
      const auto emitted = emit(entries[offset - 1]); if (!emitted.has_value()) return cppan::unexpected(emitted.error());
    }
    return true;
  };
  for (const auto& result : {section("Project memory (this workspace):", *project), section("User memory (everywhere):", *user)})
    if (!result.has_value()) return cppan::unexpected(result.error());
  if (omitted > 0) {
    lines.push_back("");
    lines.push_back("- " + std::to_string(omitted) + (omitted == 1 ? " memory entry" : " memory entries") + " omitted from this prompt; show them with /dsh memory list.");
  }
  lines.push_back("</" + tag + ">");
  std::string result;
  for (std::size_t index = 0; index < lines.size(); ++index) { if (index > 0) result.push_back('\n'); result += lines[index]; }
  return result;
}
[[nodiscard]] std::string_view sanitizeMemoryTextFast(std::string_view raw) { if (raw.empty()) return ""; static thread_local std::string storage; const cppan::Result<std::string> built = sanitizeMemoryText(raw); if (!built.has_value()) throw built.error(); storage = *built; return storage; }
[[nodiscard]] std::string_view normalizeMemoryTextFast(std::string_view raw) { if (raw.empty()) return ""; static thread_local std::string storage; const cppan::Result<std::string> built = normalizeMemoryText(raw); if (!built.has_value()) throw built.error(); storage = *built; return storage; }
[[nodiscard]] const cppan::Json* readMemoryFileFast(std::string_view file, const cppan::Json& scope) { if (file.empty()) { static const cppan::Json value = cppan::Json::array(); return &value; } static thread_local cppan::Json storage; const cppan::Result<cppan::Json> built = readMemoryFile(file, scope); if (!built.has_value()) throw built.error(); storage = *built; return &storage; }
[[nodiscard]] std::string_view formatMemorySectionFast(const cppan::Json& set) { if (set.is_object()) { const cppan::Json* all = set.find("all"); if (all != nullptr && all->is_array() && all->as_array().empty()) return ""; } static thread_local std::string storage; const cppan::Result<std::string> built = formatMemorySection(set); if (!built.has_value()) throw built.error(); storage = *built; return storage; }
}  // namespace memory_store
