// Port of src.terminal.components.transcript.tool-label (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module tool_label;
namespace tool_label {
namespace {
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
[[nodiscard]] std::string fallback_tone(std::string_view name) {
  std::uint32_t hash = 0;
  std::size_t index = 0;
  while (index < name.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(name, next);
    std::uint32_t value = 0;
    if (cp.has_value()) { value = *cp; index = next; }
    else { value = static_cast<unsigned char>(name[index]); ++index; }
    hash = hash * 31u + value;
  }
  constexpr std::string_view tones[] = {"accent", "brand", "code", "success", "warning"};
  return std::string(tones[hash % 5u]);
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> toolCallTone(std::string_view name) {
  std::string tone;
  if (name == "edit" || name == "write" || name == "apply_patch") tone = "warning";
  else if (name == "read" || name == "read_image") tone = "code";
  else if (name == "dsh_ocr" || name == "ocr") tone = "accent";
  else if (name == "web_search" || name == "deepseek_web_search" || name == "websearch") tone = "brand";
  else if (name == "bash" || name == "sh" || name == "shell") tone = "success";
  else if (name == "browser") tone = "error";
  else tone = fallback_tone(name);
  return cppan::Json::string(std::move(tone));
}
[[nodiscard]] cppan::Result<std::string> toolCallLabel(std::string_view name) {
  if (name == "edit" || name == "write" || name == "apply_patch") return std::string("Edit");
  if (name == "read" || name == "read_image") return std::string("Read");
  if (name == "dsh_ocr" || name == "ocr") return std::string("OCR");
  if (name == "web_search" || name == "deepseek_web_search" || name == "websearch") return std::string("Websearch");
  if (name == "bash" || name == "sh" || name == "shell") return std::string("Bash");
  if (name == "browser") return std::string("Browser");
  if (name.empty()) return std::string{};
  std::size_t next = 0;
  const auto cp = decode_utf8(name, next);
  if (!cp.has_value()) return std::string(name);
  std::string out;
  if (*cp >= 'a' && *cp <= 'z') out.push_back(static_cast<char>(*cp - 'a' + 'A'));
  else out.append(name.substr(0, next));
  out.append(name.substr(next));
  return out;
}
}  // namespace tool_label
