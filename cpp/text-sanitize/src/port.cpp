// Port of src.shared.text.text-sanitize (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module text_sanitize;
namespace text_sanitize {
namespace {
[[nodiscard]] bool is_control(std::uint32_t cp) {
  return cp <= 0x09 || (cp >= 0x0B && cp <= 0x1F) || (cp >= 0x7F && cp <= 0x9F);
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
  index += length;
  return cp;
}
[[nodiscard]] std::size_t marker_length(std::string_view text, std::size_t index,
                                        unsigned char ascii, unsigned char c1) {
  if (index + 1 >= text.size()) return 0;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const unsigned char second = static_cast<unsigned char>(text[index + 1]);
  if (first == 0x1B && second == ascii) return 2;
  if (first == 0xC2 && second == c1) return 2;
  return 0;
}
[[nodiscard]] std::string remove_osc(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  std::size_t index = 0;
  while (index < text.size()) {
    const std::size_t marker = marker_length(text, index, ']', 0x9D);
    if (marker == 0) { out.push_back(text[index++]); continue; }
    std::size_t pos = index + marker;
    while (pos < text.size()) {
      if (text[pos] == '\x07') { ++pos; break; }
      if (text[pos] == '\x1B' && pos + 1 < text.size() && text[pos + 1] == '\\') {
        pos += 2;
        break;
      }
      ++pos;
    }
    index = pos;
  }
  return out;
}
[[nodiscard]] std::optional<std::size_t> csi_end(std::string_view text, std::size_t index) {
  const std::size_t marker = marker_length(text, index, '[', 0x9B);
  if (marker == 0) return std::nullopt;
  std::size_t pos = index + marker;
  while (pos < text.size()) {
    const unsigned char ch = static_cast<unsigned char>(text[pos]);
    if (ch < 0x30 || ch > 0x3F) break;
    ++pos;
  }
  while (pos < text.size()) {
    const unsigned char ch = static_cast<unsigned char>(text[pos]);
    if (ch < 0x20 || ch > 0x2F) break;
    ++pos;
  }
  if (pos >= text.size()) return std::nullopt;
  const unsigned char final = static_cast<unsigned char>(text[pos]);
  if (final < 0x40 || final > 0x7E) return std::nullopt;
  return pos + 1;
}
[[nodiscard]] std::string remove_csi(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  std::size_t index = 0;
  while (index < text.size()) {
    const auto end = csi_end(text, index);
    if (end.has_value()) { index = *end; continue; }
    out.push_back(text[index++]);
  }
  return out;
}
[[nodiscard]] std::string remove_escape(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  for (std::size_t index = 0; index < text.size();) {
    if (text[index] == '\x1B' && index + 1 < text.size()) {
      const unsigned char next = static_cast<unsigned char>(text[index + 1]);
      if (next >= 0x40 && next <= 0x5F) { index += 2; continue; }
    }
    out.push_back(text[index++]);
  }
  return out;
}
[[nodiscard]] std::string remove_controls(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  std::size_t index = 0;
  while (index < text.size()) {
    const std::size_t start = index;
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { out.push_back(text[index]); ++index; continue; }
    if (!is_control(*cp)) out.append(text.substr(start, index - start));
  }
  return out;
}
[[nodiscard]] std::string display_text(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  constexpr char hex[] = "0123456789abcdef";
  std::size_t index = 0;
  while (index < text.size()) {
    const std::size_t start = index;
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { out.push_back(text[index]); ++index; continue; }
    if (is_control(*cp)) {
      const std::uint32_t value = *cp;
      out += "\\x";
      out.push_back(hex[(value >> 4) & 0x0F]);
      out.push_back(hex[value & 0x0F]);
    } else {
      out.append(text.substr(start, index - start));
    }
  }
  return out;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> displayText(std::string_view text) {
  return display_text(text);
}
[[nodiscard]] cppan::Result<std::string> displayInlineText(std::string_view text) {
  const std::string escaped = display_text(text);
  std::string out;
  out.reserve(escaped.size());
  for (const char ch : escaped) {
    if (ch == '\n') out += "\\x0a";
    else out.push_back(ch);
  }
  return out;
}
[[nodiscard]] cppan::Result<std::string> sanitizePastedText(std::string_view text) {
  return remove_controls(remove_escape(remove_csi(remove_osc(text))));
}
[[nodiscard]] cppan::Result<std::string> stripAnsi(std::string_view line) {
  return remove_csi(remove_osc(line));
}
}  // namespace text_sanitize
