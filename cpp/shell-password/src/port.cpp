// Port of src.terminal.chat.composer.shell-password (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module shell_password;
namespace shell_password { namespace {
[[nodiscard]] bool is_ws(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 || cp == 0x1680 ||
         cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 || cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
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
    cp = (cp << 6) | static_cast<std::uint32_t>(next & 0x3F); }
  index += length; return cp;
}
[[nodiscard]] std::string trim_ws(std::string_view text) {
  std::size_t start = 0; while (start < text.size()) {
    std::size_t next = start; const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    start = next;
  }
  std::size_t cursor = start, end = start; while (cursor < text.size()) { std::size_t next = cursor;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { end = text.size(); break; }
    if (!is_ws(*cp)) end = next;
    cursor = next;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] bool marker(std::string_view text, std::size_t index, char ascii, unsigned char c1) {
  if (index + 1 >= text.size()) return false;
  const unsigned char first = static_cast<unsigned char>(text[index]); const unsigned char second = static_cast<unsigned char>(text[index + 1]);
  return (first == 0x1B && second == static_cast<unsigned char>(ascii)) || (first == 0xC2 && second == c1);
}
[[nodiscard]] std::string strip_ansi(std::string_view text) {
  std::string out; out.reserve(text.size()); std::size_t index = 0; while (index < text.size()) {
    if (marker(text, index, ']', 0x9D)) { std::size_t pos = index + 2;
      while (pos < text.size()) {
        if (text[pos] == '\x07') { ++pos; break; }
        if (text[pos] == '\x1B' && pos + 1 < text.size() && text[pos + 1] == '\\') { pos += 2; break; }
        ++pos; }
      index = pos; continue;
    }
    if (marker(text, index, '[', 0x9B)) { std::size_t pos = index + 2;
      while (pos < text.size() && text[pos] >= '0' && text[pos] <= '?') ++pos;
      while (pos < text.size() && text[pos] >= ' ' && text[pos] <= '/') ++pos;
      if (pos < text.size() && text[pos] >= '@' && text[pos] <= '~') { index = pos + 1; continue; }
    }
    out.push_back(text[index++]); }
  return out;
}
[[nodiscard]] char ascii_lower(char value) {
  return value >= 'A' && value <= 'Z' ? static_cast<char>(value - 'A' + 'a') : value;
}
[[nodiscard]] bool contains_keyword(std::string_view line) {
  std::string lowered; lowered.reserve(line.size());
  for (const char ch : line) lowered.push_back(ascii_lower(ch));
  for (const std::string_view word : {"password", "passwd", "passphrase", "密码", "口令"})
    if (lowered.find(word) != std::string::npos) return true;
  for (std::size_t pos = 0; pos + 3 <= lowered.size(); ++pos) {
    if (lowered.substr(pos, 3) != "pin") continue;
    const char previous = pos == 0 ? '\0' : lowered[pos - 1];
    const char next = pos + 3 < lowered.size() ? lowered[pos + 3] : '\0';
    const auto word_char = [](char ch) { return (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '_'; };
    if (!word_char(previous) && !word_char(next)) return true;
  }
  return false;
}
[[nodiscard]] cppan::Json undefined_marker() {
  cppan::Json::Object object; object.emplace_back("$opaque", cppan::Json::string("undefined"));
  return cppan::Json::object(object);
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> normalizeShellChunk(std::string_view chunk) {
  std::string out; out.reserve(chunk.size());
  for (std::size_t index = 0; index < chunk.size(); ++index) {
    if (chunk[index] == '\r') {
      if (index + 1 < chunk.size() && chunk[index + 1] == '\n') ++index;
      out.push_back('\n');
    } else out.push_back(chunk[index]);
  }
  return out;
}
[[nodiscard]] cppan::Result<cppan::Json> detectShellPasswordPrompt(std::string_view text) {
  const std::string normalized = normalizeShellChunk(strip_ansi(text)).value();
  std::size_t end = normalized.size(); while (end > 0) {
    std::size_t start = end; while (start > 0 && normalized[start - 1] != '\n') --start;
    const std::string line = trim_ws(std::string_view(normalized).substr(start, end - start));
    if (!line.empty()) {
      if (line.size() > 200) return undefined_marker();
      if (!contains_keyword(line)) return undefined_marker();
      if (!(line.ends_with(":") || line.ends_with("："))) return undefined_marker();
      return cppan::Json::string(line);
    }
    end = start == 0 ? 0 : start - 1;
  }
  return undefined_marker();
}
}  // namespace shell_password
