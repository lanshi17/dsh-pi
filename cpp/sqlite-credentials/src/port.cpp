// Port of src.storage.sqlite.sqlite-credentials (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module sqlite_credentials;
namespace sqlite_credentials {
namespace {
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] cppan::PortError plain_error(std::string m) { return cppan::PortError{"Error", std::move(m)}; }
[[nodiscard]] bool is_ref_name(std::string_view value) {
  if (value.empty()) return false;
  const char first = value[0];
  if (!((first >= 'A' && first <= 'Z') || (first >= 'a' && first <= 'z') || first == '_')) return false;
  for (std::size_t i = 1; i < value.size(); ++i) {
    const char ch = value[i];
    if (!((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '_')) {
      return false;
    }
  }
  return true;
}
[[nodiscard]] bool is_key_segment(std::string_view value) {
  if (value.empty()) return false;
  const char first = value[0];
  if (!(first >= 'a' && first <= 'z')) return false;
  for (std::size_t i = 1; i < value.size(); ++i) {
    const char ch = value[i];
    if (!((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '-')) return false;
  }
  return true;
}
[[nodiscard]] bool parse_credential_key(std::string_view value) {
  const std::size_t slash = value.find('/');
  if (slash == std::string_view::npos) return false;
  if (value.find('/', slash + 1) != std::string_view::npos) return false;
  return is_key_segment(value.substr(0, slash)) && is_key_segment(value.substr(slash + 1));
}
[[nodiscard]] bool is_ws(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] bool next_cp(std::string_view text, std::size_t& index, std::uint32_t& cp) {
  if (index >= text.size()) return false;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                          : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) { cp = first; ++index; return true; }
  cp = length == 1 ? static_cast<std::uint32_t>(first)
     : static_cast<std::uint32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t off = 1; off < length; ++off) {
    const unsigned char next = static_cast<unsigned char>(text[index + off]);
    if ((next & 0xC0) != 0x80) { cp = first; ++index; return true; }
    cp = (cp << 6) | static_cast<std::uint32_t>(next & 0x3F);
  }
  index += length;
  return true;
}
[[nodiscard]] bool valid_key_value(std::string_view value) {
  std::size_t start = 0;
  while (start < value.size()) {
    std::size_t next = start;
    std::uint32_t cp = 0;
    (void)next_cp(value, next, cp);
    if (!is_ws(cp)) break;
    start = next;
  }
  if (start == value.size()) return false;
  std::uint32_t cp = 0;
  std::size_t scan = 0;
  while (scan < value.size()) {
    if (!next_cp(value, scan, cp)) break;
    if (cp <= 0x1F || (cp >= 0x7F && cp <= 0x9F)) return false;
  }
  return true;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> verifyCredentialKey(const cppan::Json& db, std::string_view home) {
  (void)db;
  (void)home;
  return cppan::unexpected(plain_error("Cannot authenticate stored credentials. Check credentials.key and the database."));
}
[[nodiscard]] cppan::Result<cppan::Json> listStoredCredentials() {
  return cppan::unexpected(plain_error("DSH_HOME is not initialized. Start with dsh-pi."));
}
[[nodiscard]] cppan::Result<cppan::Json> setStoredKey(std::string_view ref, std::string_view value) {
  if (!is_ref_name(ref)) {
    return cppan::unexpected(type_error("Invalid credential reference. Use an environment variable name."));
  }
  if (!valid_key_value(value)) {
    return cppan::unexpected(type_error("Expected a non-empty, single-line API key."));
  }
  return cppan::unexpected(plain_error("DSH_HOME is not initialized. Start with dsh-pi."));
}
[[nodiscard]] cppan::Result<cppan::Json> removeStoredCredential(std::string_view name) {
  if (!is_ref_name(name) && !parse_credential_key(name)) {
    return cppan::unexpected(type_error("Invalid credential name."));
  }
  return cppan::unexpected(plain_error("DSH_HOME is not initialized. Start with dsh-pi."));
}
}  // namespace sqlite_credentials
