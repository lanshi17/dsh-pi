// Port of src.security.trust-store (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <array>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <map>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module trust_store;
namespace trust_store {
namespace {
using cppan::Json;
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
  std::vector<unsigned char> message(text.begin(), text.end());
  const std::uint64_t bit_length = static_cast<std::uint64_t>(message.size()) * 8;
  message.push_back(0x80);
  while (message.size() % 64 != 56) message.push_back(0);
  for (int shift = 56; shift >= 0; shift -= 8) message.push_back(static_cast<unsigned char>(bit_length >> shift));
  const auto rotr = [](std::uint32_t x, unsigned n) { return (x >> n) | (x << (32 - n)); };
  for (std::size_t offset = 0; offset < message.size(); offset += 64) {
    std::array<std::uint32_t, 64> w{};
    for (std::size_t i = 0; i < 16; ++i) {
      const std::size_t at = offset + i * 4;
      w[i] = (static_cast<std::uint32_t>(message[at]) << 24) |
             (static_cast<std::uint32_t>(message[at + 1]) << 16) |
             (static_cast<std::uint32_t>(message[at + 2]) << 8) | message[at + 3];
    }
    for (std::size_t i = 16; i < 64; ++i) {
      const std::uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
      const std::uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
      w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    std::uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (std::size_t i = 0; i < 64; ++i) {
      const std::uint32_t s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const std::uint32_t ch = (e & f) ^ (~e & g);
      const std::uint32_t t1 = hh + s1 + ch + k[i] + w[i];
      const std::uint32_t s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const std::uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
      const std::uint32_t t2 = s0 + maj;
      hh = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  char buffer[65];
  for (std::size_t i = 0; i < 8; ++i) {
    for (int nibble = 0; nibble < 8; ++nibble) {
      const unsigned digit = (h[i] >> (28 - nibble * 4)) & 0xF;
      buffer[i * 8 + nibble] = digit < 10 ? static_cast<char>('0' + digit) : static_cast<char>('a' + digit - 10);
    }
  }
  buffer[64] = '\0';
  return std::string(buffer);
}
[[nodiscard]] std::string base_cwd() {
  std::error_code error;
  const char* pwd = std::getenv("PWD");
  if (pwd != nullptr && *pwd != '\0') {
    std::filesystem::path canonical = std::filesystem::path(pwd).lexically_normal();
    if (!error) return canonical.string();
    std::filesystem::path absolute = std::filesystem::absolute(pwd, error);
    if (!error) return absolute.string();
  }
  return std::filesystem::current_path(error).string();
}
[[nodiscard]] cppan::PortError error(std::string message) {
  return cppan::PortError{"Error", std::move(message)};
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> sha256Text(std::string_view text) { return sha256(text); }
[[nodiscard]] cppan::Result<std::map<std::string, std::string>> readTrustFile(std::string_view filePath) {
  std::map<std::string, std::string> trust;
  std::string path(filePath);
  if (!path.starts_with('/')) path = base_cwd() + "/" + path;
  std::error_code type_error_code;
  if (!std::filesystem::is_regular_file(path, type_error_code)) return trust;
  std::ifstream input(path, std::ios::binary);
  if (!input) return trust;
  const std::string content((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
  Json parsed;
  try {
    parsed = cppan::parse(content);
  } catch (...) {
    return trust;
  }
  if (!parsed.is_object()) return trust;
  const Json* files = parsed.find("files");
  if (files == nullptr || !files->is_object()) return trust;
  for (const auto& [name, value] : files->as_object()) {
    if (value.is_string()) trust.emplace(name, value.as_string());
  }
  return trust;
}
[[nodiscard]] cppan::Result<cppan::Json> writeTrustFile(std::string_view filePath, const cppan::Json& files) {
  if (filePath.empty()) return cppan::unexpected(error("ENOENT: no such file or directory, rename 'tmp' -> ''"));
  std::string path(filePath);
  if (!path.starts_with('/')) path = base_cwd() + "/" + path;
  const Json payload = Json::object({{"version", Json::integer(1)}, {"files", files}});
  std::error_code ec;
  const std::filesystem::path target(path);
  if (!target.parent_path().empty()) std::filesystem::create_directories(target.parent_path(), ec);
  if (ec) return cppan::unexpected(error("ENOENT: cannot create directory"));
  std::ofstream output(target, std::ios::binary | std::ios::trunc);
  if (!output) return cppan::unexpected(error("ENOENT: cannot write file"));
  output << cppan::dump(payload, true) << "\n";
  return Json::object({{"$opaque", Json::string("undefined")}});
}
[[nodiscard]] const std::map<std::string, std::string>& empty_trust_map() {
  static const std::map<std::string, std::string> value;
  return value;
}
[[nodiscard]] std::string_view sha256TextFast(std::string_view text) {
  if (text.empty()) return "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
  static thread_local std::string storage;
  const cppan::Result<std::string> built = sha256Text(text);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return storage;
}
[[nodiscard]] const std::map<std::string, std::string>* readTrustFileFast(std::string_view filePath) {
  if (filePath.empty()) return &empty_trust_map();
  static thread_local std::map<std::string, std::string> storage;
  const cppan::Result<std::map<std::string, std::string>> built = readTrustFile(filePath);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
}  // namespace trust_store
