// Port of src.shared.text.rule-text (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module rule_text;
namespace rule_text { namespace {
[[nodiscard]] bool is_ws(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] bool is_control(std::uint32_t cp) { return cp <= 0x1F || (cp >= 0x7F && cp <= 0x9F); }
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
[[nodiscard]] std::size_t skip_ws(std::string_view text, std::size_t index) {
  while (index < text.size()) {
    std::size_t next = index; const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    index = next;
  }
  return index;
}
[[nodiscard]] std::string trim_ws(std::string_view text) {
  const std::size_t start = skip_ws(text, 0);
  std::size_t cursor = start, end = start; while (cursor < text.size()) {
    std::size_t next = cursor; const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { end = text.size(); break; }
    if (!is_ws(*cp)) end = next;
    cursor = next;
  }
  return std::string(text.substr(start, end - start));
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> sanitizeRuleText(std::string_view raw) {
  std::size_t start = 0; std::size_t cursor = skip_ws(raw, 0); bool marker = false;
  if (cursor < raw.size()) {
    if (raw[cursor] == '-' || raw[cursor] == '*' || raw[cursor] == '+') { marker = true; ++cursor; }
    else {
      const std::size_t digits = cursor; while (cursor < raw.size() && raw[cursor] >= '0' && raw[cursor] <= '9') ++cursor;
      if (cursor > digits && cursor < raw.size() && (raw[cursor] == '.' || raw[cursor] == ')')) {
        marker = true; ++cursor;
      }
    }
  }
  if (marker) { const std::size_t after = skip_ws(raw, cursor); if (after > cursor) start = after; }
  std::string replaced; std::size_t index = start;
  while (index < raw.size()) {
    const std::size_t begin = index;
    const auto cp = decode_utf8(raw, index);
    if (!cp.has_value()) { replaced.push_back(raw[index]); ++index; continue; }
    if (!is_control(*cp)) { replaced.append(raw, begin, index - begin); continue; }
    replaced.push_back(' ');
    while (index < raw.size()) {
      std::size_t next = index;
      const auto next_cp = decode_utf8(raw, next);
      if (!next_cp.has_value() || !is_control(*next_cp)) break;
      index = next;
    }
  }
  std::string collapsed; index = 0;
  while (index < replaced.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(replaced, next);
    if (cp.has_value() && is_ws(*cp)) {
      index = next;
      while (index < replaced.size()) {
        std::size_t step = index;
        const auto current = decode_utf8(replaced, step);
        if (!current.has_value() || !is_ws(*current)) break;
        index = step;
      }
      collapsed.push_back(' '); continue;
    }
    if (!cp.has_value()) { collapsed.push_back(replaced[index]); ++index; continue; }
    collapsed.append(replaced, index, next - index); index = next;
  }
  return trim_ws(collapsed);
}
}  // namespace rule_text
