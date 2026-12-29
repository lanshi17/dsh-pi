// Port of src.terminal.chat.git.commit (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module commit;
namespace commit {
namespace {
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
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
[[nodiscard]] std::string trim_ws(std::string_view text) {
  std::size_t start = 0;
  while (start < text.size()) { std::size_t next = start; const auto cp = decode_utf8(text, next); if (!cp.has_value() || !is_ws(*cp)) break; start = next; }
  std::size_t cursor = start, end = start;
  while (cursor < text.size()) { std::size_t next = cursor; const auto cp = decode_utf8(text, next); if (!cp.has_value()) { end = text.size(); break; } if (!is_ws(*cp)) end = next; cursor = next; }
  return std::string(text.substr(start, end - start));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> parseCommitRequest(std::string_view raw) {
  const std::string message = trim_ws(raw);
  if (!message.empty() && message.front() == '-') {
    return cppan::Json::object({{"error", cppan::Json::string("Unknown flag. Usage: /commit [message]")}});
  }
  cppan::Json request = message.empty() ? cppan::Json::object() : cppan::Json::object({{"message", cppan::Json::string(message)}});
  return cppan::Json::object({{"request", std::move(request)}});
}
[[nodiscard]] cppan::Result<cppan::Json> registerCommitRecorder(const cppan::Json& ctx, const cppan::Json& current) {
  (void)current;
  if (ctx.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'on')"));
  return cppan::unexpected(type_error("ctx.on is not a function"));
}
[[nodiscard]] const cppan::Json* parseCommitRequestFast(std::string_view raw) {
  if (raw.empty()) {
    static const cppan::Json value = cppan::Json::object({{"request", cppan::Json::object()}});
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = parseCommitRequest(raw);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
}  // namespace commit
