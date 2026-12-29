// Port of src.terminal.chat.workspace.skill-invocation (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module skill_invocation;
namespace skill_invocation {
namespace {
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
[[nodiscard]] std::string_view trim_ws(std::string_view text) {
  std::size_t start = 0;
  while (start < text.size()) {
    std::size_t next = start;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    start = next;
  }
  std::size_t cursor = start, end = start;
  while (cursor < text.size()) {
    std::size_t next = cursor;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { end = text.size(); break; }
    if (!is_ws(*cp)) end = next;
    cursor = next;
  }
  return text.substr(start, end - start);
}
}  // namespace
[[nodiscard]] SkillCommandFast parseSkillCommandFast(std::string_view text) {
  constexpr std::string_view prefix = "/skill:";
  const std::string_view rest = text.size() > prefix.size() ? text.substr(prefix.size()) : std::string_view{};
  std::size_t index = 0;
  bool separated = false;
  std::size_t separator = rest.size();
  while (index < rest.size()) {
    if (rest[index] == '[') { separated = true; separator = index; break; }
    std::size_t next = index;
    const auto cp = decode_utf8(rest, next);
    if (!cp.has_value()) { ++index; continue; }
    if (is_ws(*cp)) { separated = true; separator = index; break; }
    index = next;
  }
  if (!separated) return SkillCommandFast{rest, std::string_view{}};
  return SkillCommandFast{rest.substr(0, separator), trim_ws(rest.substr(separator))};
}
[[nodiscard]] cppan::Result<cppan::Json> parseSkillCommand(std::string_view text) {
  const SkillCommandFast parsed = parseSkillCommandFast(text);
  cppan::Json::Object result;
  result.emplace_back("name", cppan::Json::string(std::string(parsed.name)));
  result.emplace_back("instructions", cppan::Json::string(std::string(parsed.instructions)));
  return cppan::Json::object(std::move(result));
}
}  // namespace skill_invocation
