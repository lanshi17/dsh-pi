// Port of src.evolution.service (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module service;
namespace service {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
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
    for (std::size_t i = 0; i < 16; ++i) { const std::size_t at = off + i * 4; w[i] = (static_cast<std::uint32_t>(msg[at]) << 24) | (static_cast<std::uint32_t>(msg[at + 1]) << 16) | (static_cast<std::uint32_t>(msg[at + 2]) << 8) | msg[at + 3]; }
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
[[nodiscard]] std::string number_text(double value) {
  if (std::floor(value) == value && std::fabs(value) < 1e15) { char buf[64]; std::snprintf(buf, sizeof(buf), "%.0f", value); return buf; }
  char buf[64]; std::snprintf(buf, sizeof(buf), "%.15g", value); return buf;
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_number()) return number_text(value->as_number());
  if (value->is_array()) { std::string out; bool first = true; for (const Json& item : value->as_array()) { if (!first) out += ","; first = false; out += js_string(&item); } return out; }
  return "[object Object]";
}
[[nodiscard]] std::string slug_asset_name(const Json* value) {
  if (value == nullptr) return "";
  std::string lowered;
  for (char ch : value->as_string()) lowered.push_back(ch >= 'A' && ch <= 'Z' ? static_cast<char>(ch - 'A' + 'a') : ch);
  std::string slug; bool separator = false;
  for (const char ch : lowered) {
    if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')) { slug.push_back(ch); separator = false; }
    else if (!separator) { slug.push_back('-'); separator = true; }
  }
  while (!slug.empty() && slug.front() == '-') slug.erase(slug.begin());
  while (!slug.empty() && slug.back() == '-') slug.pop_back();
  if (slug.empty()) slug = "asset";
  if (slug.size() <= 56) return slug;
  const std::string hash = sha256(value->as_string()).substr(0, 8);
  return slug.substr(0, 55) + "-" + hash;
}
[[nodiscard]] std::string_view slug_asset_name_view(const cppan::Json* value, std::string& out) {
  out.clear();
  if (value == nullptr) return out;
  const std::string& text = value->as_string();
  bool separator = false;
  for (const char raw : text) {
    const char ch = raw >= 'A' && raw <= 'Z' ? static_cast<char>(raw - 'A' + 'a') : raw;
    if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9')) { out.push_back(ch); separator = false; }
    else if (!separator) { out.push_back('-'); separator = true; }
  }
  while (!out.empty() && out.front() == '-') out.erase(out.begin());
  while (!out.empty() && out.back() == '-') out.pop_back();
  if (out.empty()) out = "asset";
  if (out.size() > 56) {
    const std::string hash = sha256(value->as_string()).substr(0, 8);
    out.resize(55);
    out.push_back('-');
    out += hash;
  }
  return out;
}
[[nodiscard]] std::string trim_ws(std::string_view text) {
  const auto is_space = [](unsigned char ch) { return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\f' || ch == '\v'; };
  std::size_t start = 0, end = text.size();
  while (start < end && is_space(static_cast<unsigned char>(text[start]))) ++start;
  while (end > start && is_space(static_cast<unsigned char>(text[end - 1]))) --end;
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] std::optional<std::array<double, 3>> semver_core(const Json* version) {
  if (version == nullptr) return std::nullopt;
  if (version->is_null()) return std::nullopt;
  if (!version->is_string()) return std::nullopt;
  const std::string text = trim_ws(version->as_string());
  std::size_t pos = 0;
  const auto part = [&](double& out) -> bool {
    const std::size_t start = pos;
    while (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') ++pos;
    if (pos == start) return false;
    char* end = nullptr;
    out = std::strtod(text.substr(start, pos - start).c_str(), &end);
    return true;
  };
  std::array<double, 3> core{};
  if (!part(core[0])) return std::nullopt;
  if (pos >= text.size() || text[pos] != '.') return std::nullopt;
  ++pos;
  if (!part(core[1])) return std::nullopt;
  if (pos >= text.size() || text[pos] != '.') return std::nullopt;
  ++pos;
  if (!part(core[2])) return std::nullopt;
  return core;
}
}  // namespace
[[nodiscard]] std::string_view registryAssetNameFast(const cppan::Json& target) {
  if (target.is_null()) throw type_error("Cannot read properties of null (reading 'kind')");
  const Json* kind = target.is_object() ? target.find("kind") : nullptr;
  const auto name = [&]() -> const Json* { return target.is_object() ? target.find("name") : nullptr; };
  if (kind != nullptr && kind->is_string() && kind->as_string() == "skill") {
    const Json* value = name();
    if (value != nullptr && value->is_string()) return value->as_string();
    static thread_local std::string storage;
    storage = js_string(value);
    return storage;
  }
  const Json* name_field = name();
  if (name_field == nullptr) throw type_error("Cannot read properties of undefined (reading 'toLowerCase')");
  if (name_field->is_null()) throw type_error("Cannot read properties of null (reading 'toLowerCase')");
  if (!name_field->is_string()) throw type_error("value.toLowerCase is not a function");
  static thread_local std::string storage;
  static thread_local std::string slug_buffer;
  const std::string_view slug = slug_asset_name_view(name_field, slug_buffer);
  if (kind != nullptr && kind->is_string() && kind->as_string() == "prompt") {
    storage.clear();
    storage += "dsh-pi-";
    storage.append(slug);
    return storage;
  }
  const Json* scope = target.is_object() ? target.find("scope") : nullptr;
  storage.clear();
  storage += "dsh-pi-command-";
  storage += js_string(scope);
  storage.push_back('-');
  storage.append(slug);
  return storage;
}
[[nodiscard]] std::string_view nextPatchVersionFast(const cppan::Json& versions) {
  if (versions.is_null()) throw type_error("versions is not iterable");
  if (versions.is_string()) return "0.0.1";
  if (!versions.is_array()) throw type_error("versions is not iterable");
  if (versions.as_array().empty()) return "0.0.1";
  std::array<double, 3> best{0.0, 0.0, 0.0};
  for (const Json& version : versions.as_array()) {
    if (version.is_null()) throw type_error("Cannot read properties of null (reading 'trim')");
    if (!version.is_string()) throw type_error("version.trim is not a function");
    const auto core = semver_core(&version);
    if (!core.has_value()) continue;
    if ((*core)[0] > best[0] || ((*core)[0] == best[0] && ((*core)[1] > best[1] || ((*core)[1] == best[1] && (*core)[2] > best[2])))) best = *core;
  }
  static thread_local std::string storage;
  storage = number_text(best[0]) + "." + number_text(best[1]) + "." + number_text(best[2] + 1.0);
  return storage;
}
[[nodiscard]] cppan::Result<std::string> registryAssetName(const cppan::Json& target) {
  try {
    return std::string(registryAssetNameFast(target));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<std::string> nextPatchVersion(const cppan::Json& versions) {
  try {
    return std::string(nextPatchVersionFast(versions));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace service
