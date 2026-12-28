// Port of src.providers.keys.provider-keys (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module provider_keys;
namespace provider_keys {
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
  index += length;
  return cp;
}
[[nodiscard]] std::string trim_js(std::string_view text) {
  std::size_t begin = 0;
  while (begin < text.size()) {
    std::size_t next = begin;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    begin = next;
  }
  std::size_t end = text.size();
  while (end > begin) {
    std::size_t start = end - 1;
    while (start > begin && (static_cast<unsigned char>(text[start]) & 0xC0) == 0x80) --start;
    std::size_t next = start;
    const auto cp = decode_utf8(text, next);
    if (cp.has_value() && next == end && is_ws(*cp)) end = start;
    else break;
  }
  return std::string(text.substr(begin, end - begin));
}
[[nodiscard]] std::string number_text(double value) {
  if (!std::isfinite(value)) return std::isnan(value) ? "NaN" : value > 0 ? "Infinity" : "-Infinity";
  if (value == 0.0) return "0";
  if (std::trunc(value) == value && std::fabs(value) < 1e15) return std::to_string(static_cast<std::int64_t>(value));
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%.15g", value);
  return buffer;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> providerKeyRef(std::string_view baseRef, double index) {
  if (index <= 1.0) return std::string(baseRef);
  return std::string(baseRef) + "_" + number_text(index);
}
[[nodiscard]] cppan::Result<std::string> maskProviderKeyPrefix(std::string_view value) {
  const std::string key = trim_js(value);
  if (key.empty()) return std::string();
  std::size_t count = 0, prefix_bytes = 0, index = 0;
  while (index < key.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(key, next);
    const std::size_t width = cp.has_value() ? next - index : 1;
    if (count == 3) prefix_bytes = index;
    ++count;
    index += width;
  }
  if (count < 12) return std::string("••••••••");
  if (count == 3) prefix_bytes = key.size();
  else if (count > 3) {
    // prefix_bytes already set at the fourth character boundary
  }
  return key.substr(0, prefix_bytes) + "••••••••";
}
}  // namespace provider_keys
