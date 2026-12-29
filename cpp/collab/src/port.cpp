// Port of src.shared.runtime.collab (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module collab;
namespace collab {
namespace {
bool collab_enabled = false;
[[nodiscard]] bool marker(std::string_view text, std::size_t index, char ascii) {
  return index + 1 < text.size() && text[index] == 0x1B && text[index + 1] == ascii;
}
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
  index += length; return cp;
}
[[nodiscard]] std::string remove_osc(std::string_view text) {
  std::string out; out.reserve(text.size());
  std::size_t index = 0;
  while (index < text.size()) {
    if (!marker(text, index, ']')) { out.push_back(text[index++]); continue; }
    const std::size_t bel = text.find('\x07', index + 2);
    if (bel != std::string_view::npos) { index = bel + 1; continue; }
    const std::size_t close = text.rfind("\x1B\\");
    if (close != std::string_view::npos && close >= index + 2) { index = close + 2; continue; }
    out.push_back(text[index++]);
  }
  return out;
}
[[nodiscard]] std::string remove_csi(std::string_view text) {
  std::string out; out.reserve(text.size());
  std::size_t index = 0;
  while (index < text.size()) {
    if (marker(text, index, '[')) {
      std::size_t pos = index + 2;
      while (pos < text.size() && ((text[pos] >= '0' && text[pos] <= '9') || text[pos] == ';' || text[pos] == '?')) ++pos;
      while (pos < text.size() && text[pos] >= ' ' && text[pos] <= '/') ++pos;
      if (pos < text.size() && text[pos] >= '@' && text[pos] <= '~') { index = pos + 1; continue; }
    }
    out.push_back(text[index++]);
  }
  return out;
}
[[nodiscard]] std::string remove_controls(std::string_view text) {
  std::string out; out.reserve(text.size());
  std::size_t index = 0;
  while (index < text.size()) {
    const std::size_t start = index;
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { out.push_back(text[index]); ++index; continue; }
    if (!is_control(*cp)) out.append(text.substr(start, index - start));
  }
  return out;
}
[[nodiscard]] cppan::Json undefined_marker() {
  cppan::Json::Object object;
  object.emplace_back("$opaque", cppan::Json::string("undefined"));
  return cppan::Json::object(std::move(object));
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> stripTerminalControls(std::string_view text) {
  return remove_controls(remove_csi(remove_osc(text)));
}
[[nodiscard]] cppan::Result<cppan::Json> setCollabEnabled(bool enabled) {
  collab_enabled = enabled;
  return undefined_marker();
}
[[nodiscard]] cppan::Result<bool> isCollabEnabled() { return collab_enabled; }
}  // namespace collab
