// Port of src.shared.runtime.session-cwd (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <filesystem>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module session_cwd;
namespace session_cwd {
namespace {
using cppan::Json;
[[nodiscard]] bool is_ws(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::optional<std::uint32_t> decode_utf8(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                          : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) return std::nullopt;
  std::uint32_t cp = length == 1 ? static_cast<std::uint32_t>(first)
                   : static_cast<std::uint32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t offset = 1; offset < length; ++offset) {
    const unsigned char next = static_cast<unsigned char>(text[index + offset]);
    if ((next & 0xC0) != 0x80) return std::nullopt;
    cp = (cp << 6) | static_cast<std::uint32_t>(next & 0x3F);
  }
  index += length; return cp;
}
[[nodiscard]] bool has_content(std::string_view text) {
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) return true;
    if (!is_ws(*cp)) return true;
    index = next;
  }
  return false;
}
[[nodiscard]] Json undefined_marker() {
  Json::Object object;
  object.emplace_back("$opaque", Json::string("undefined"));
  return Json::object(std::move(object));
}
[[nodiscard]] bool cwd_of(const Json& value, std::string& out) {
  if (!value.is_object()) return false;
  const Json* session = value.find("session");
  if (session == nullptr || !session->is_object()) return false;
  const Json* header = session->find("header");
  if (header == nullptr || !header->is_object()) return false;
  const Json* cwd = header->find("cwd");
  if (cwd == nullptr || !cwd->is_string()) return false;
  if (!has_content(cwd->as_string())) return false;
  out = cwd->as_string();
  return true;
}
[[nodiscard]] std::string process_directory() {
  if (const char* pwd = std::getenv("PWD"); pwd != nullptr && pwd[0] != '\0') {
    std::error_code error;
    const auto canonical = std::filesystem::path(pwd).lexically_normal();
    if (!error) return canonical.string();
  }
  std::error_code error;
  return std::filesystem::current_path(error).string();
}
}  // namespace
[[nodiscard]] const cppan::Json* sessionCwdOfFast(const cppan::Json& value) {
  if (!value.is_object()) return nullptr;
  const Json* session = value.find("session");
  if (session == nullptr || !session->is_object()) return nullptr;
  const Json* header = session->find("header");
  if (header == nullptr || !header->is_object()) return nullptr;
  const Json* cwd = header->find("cwd");
  if (cwd == nullptr || !cwd->is_string()) return nullptr;
  if (!has_content(cwd->as_string())) return nullptr;
  return cwd;
}
[[nodiscard]] std::string_view sessionCwdFast(const cppan::Json& value, std::string_view cwd) {
  const Json* node = sessionCwdOfFast(value);
  if (node == nullptr) return cwd;
  return node->as_string();
}
[[nodiscard]] cppan::Result<cppan::Json> sessionCwdOf(const cppan::Json& value) {
  const cppan::Json* node = sessionCwdOfFast(value);
  if (node == nullptr) return undefined_marker();
  return cppan::Json::string(node->as_string());
}
[[nodiscard]] cppan::Result<std::string> sessionCwd(const cppan::Json& value, std::string_view cwd) {
  return std::string(sessionCwdFast(value, cwd));
}
}  // namespace session_cwd
