// Port of src.terminal.chat.workspace.find-request (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module find_request;
namespace find_request {
namespace {
constexpr std::string_view kUsage = "Usage: /find [--role you|assistant|tool|result] [text]";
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
[[nodiscard]] char ascii_lower(char value) {
  return value >= 'A' && value <= 'Z' ? static_cast<char>(value - 'A' + 'a') : value;
}
}  // namespace
[[nodiscard]] std::string_view canonical_role(std::string_view token) {
  if (token.size() == 3) {
    if (ascii_lower(token[0]) == 'y' && ascii_lower(token[1]) == 'o' && ascii_lower(token[2]) == 'u') return "you";
  } else if (token.size() == 9) {
    constexpr std::string_view assistant = "assistant";
    bool same = true;
    for (std::size_t i = 0; i < token.size(); ++i) {
      if (ascii_lower(token[i]) != assistant[i]) { same = false; break; }
    }
    if (same) return "assistant";
  } else if (token.size() == 4) {
    constexpr std::string_view tool = "tool";
    bool same = true;
    for (std::size_t i = 0; i < token.size(); ++i) {
      if (ascii_lower(token[i]) != tool[i]) { same = false; break; }
    }
    if (same) return "tool";
  } else if (token.size() == 6) {
    constexpr std::string_view result = "result";
    bool same = true;
    for (std::size_t i = 0; i < token.size(); ++i) {
      if (ascii_lower(token[i]) != result[i]) { same = false; break; }
    }
    if (same) return "result";
  }
  return {};
}
[[nodiscard]] FindRequestFast parseFindRequestFast(std::string_view raw) {
  const std::string_view text = trim_ws(raw);
  if (!text.starts_with("--role")) return FindRequestFast{nullptr, {}, text};
  const std::string_view rest = text.substr(6);
  if (rest.empty()) return FindRequestFast{kUsage.data(), {}, {}};
  std::size_t index = 0;
  const auto first = decode_utf8(rest, index);
  if (!first.has_value() || !is_ws(*first)) return FindRequestFast{kUsage.data(), {}, {}};
  while (index < rest.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(rest, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    index = next;
  }
  if (index >= rest.size()) return FindRequestFast{kUsage.data(), {}, {}};
  std::size_t token_end = index;
  while (token_end < rest.size()) {
    std::size_t step = token_end;
    const auto cp = decode_utf8(rest, step);
    if (!cp.has_value() || is_ws(*cp)) break;
    token_end = step;
  }
  const std::string_view role = canonical_role(rest.substr(index, token_end - index));
  if (role.empty()) return FindRequestFast{kUsage.data(), {}, {}};
  return FindRequestFast{nullptr, role, trim_ws(rest.substr(token_end))};
}
[[nodiscard]] cppan::Result<cppan::Json> parseFindRequest(std::string_view raw) {
  const FindRequestFast parsed = parseFindRequestFast(raw);
  if (parsed.error != nullptr) {
    cppan::Json::Object object;
    object.emplace_back("error", cppan::Json::string(parsed.error));
    return cppan::Json::object(std::move(object));
  }
  cppan::Json::Object object;
  if (!parsed.role.empty()) object.emplace_back("role", cppan::Json::string(std::string(parsed.role)));
  object.emplace_back("query", cppan::Json::string(std::string(parsed.query)));
  return cppan::Json::object(std::move(object));
}
}  // namespace find_request
