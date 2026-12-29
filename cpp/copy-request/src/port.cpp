// Port of src.terminal.chat.composer.copy-request (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module copy_request;
namespace copy_request {
namespace {
constexpr std::string_view kUsage = "Usage: /copy [n|code [n|lang]|test]";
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
[[nodiscard]] bool equals_ci(std::string_view left, std::string_view right) {
  if (left.size() != right.size()) return false;
  for (std::size_t index = 0; index < left.size(); ++index) {
    if (ascii_lower(left[index]) != ascii_lower(right[index])) return false;
  }
  return true;
}
[[nodiscard]] bool all_digits(std::string_view text) {
  if (text.empty()) return false;
  for (const char ch : text) if (ch < '0' || ch > '9') return false;
  return true;
}
[[nodiscard]] bool all_zero(std::string_view text) {
  for (const char ch : text) if (ch != '0') return false;
  return true;
}
[[nodiscard]] std::optional<double> positive_safe_integer(std::string_view digits) {
  std::size_t index = 0;
  while (index < digits.size() && digits[index] == '0') ++index;
  if (index == digits.size()) return 0.0;
  const std::string_view significant = digits.substr(index);
  constexpr std::string_view maximum = "9007199254740991";
  if (significant.size() > maximum.size()) return std::nullopt;
  if (significant.size() == maximum.size() && significant > maximum) return std::nullopt;
  double value = 0;
  for (const char ch : significant) value = value * 10.0 + static_cast<double>(ch - '0');
  return value;
}
}  // namespace
[[nodiscard]] CopyRequestFast parseCopyRequestFast(std::string_view raw) {
  const std::string_view text = trim_ws(raw);
  if (text.empty()) return CopyRequestFast{"answer", {}, 1.0, nullptr};
  if (text.size() == 4 && equals_ci(text, "test")) return CopyRequestFast{"test", {}, 0.0, nullptr};
  if (text.size() >= 4 && equals_ci(text.substr(0, 4), "code")) {
    if (text.size() == 4) return CopyRequestFast{"code", {}, 0.0, nullptr};
    if (text[4] == ' ' || text[4] == '\t') {
      std::size_t position = 4;
      while (position < text.size() && (text[position] == ' ' || text[position] == '\t')) ++position;
      if (position < text.size()) {
        std::size_t scan = position;
        bool non_whitespace = true;
        while (scan < text.size()) {
          std::size_t next = scan;
          const auto cp = decode_utf8(text, next);
          if (!cp.has_value()) { ++scan; continue; }
          if (is_ws(*cp)) { non_whitespace = false; break; }
          scan = next;
        }
        if (non_whitespace) {
          const std::string_view selector = text.substr(position);
          if (all_digits(selector) && all_zero(selector)) return CopyRequestFast{"error", {}, 0.0, kUsage.data()};
          return CopyRequestFast{"code", selector, 0.0, nullptr};
        }
      }
    }
  }
  if (all_digits(text)) {
    const auto position = positive_safe_integer(text);
    if (!position.has_value() || *position < 1.0) return CopyRequestFast{"error", {}, 0.0, kUsage.data()};
    return CopyRequestFast{"answer", {}, *position, nullptr};
  }
  return CopyRequestFast{"error", {}, 0.0, kUsage.data()};
}
[[nodiscard]] cppan::Result<cppan::Json> parseCopyRequest(std::string_view raw) {
  const CopyRequestFast result = parseCopyRequestFast(raw);
  if (result.error != nullptr) {
    cppan::Json::Object object;
    object.emplace_back("error", cppan::Json::string(result.error));
    return cppan::Json::object(std::move(object));
  }
  const std::string_view kind(result.kind);
  cppan::Json::Object object;
  object.emplace_back("kind", cppan::Json::string(std::string(kind)));
  if (kind == "code") {
    object.emplace_back("selector", cppan::Json::string(std::string(result.selector)));
  } else if (kind == "answer") {
    object.emplace_back("position", cppan::Json::real(result.position));
  }
  return cppan::Json::object(std::move(object));
}
}  // namespace copy_request
