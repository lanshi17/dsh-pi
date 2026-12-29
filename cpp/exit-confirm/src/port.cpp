// Port of src.terminal.chat.session.exit-confirm (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module exit_confirm;
namespace exit_confirm {
namespace {
[[nodiscard]] bool is_interrupt_burst(std::string_view chunk) {
  if (chunk.empty()) return false;
  for (const char ch : chunk) if (ch != '\x03') return false;
  return true;
}
[[nodiscard]] bool parse_number(std::string_view text, std::size_t& index, std::size_t end,
                                std::uint32_t& out, bool required) {
  const std::size_t start = index;
  std::uint32_t value = 0;
  while (index < end && text[index] >= '0' && text[index] <= '9') {
    value = value * 10u + static_cast<std::uint32_t>(text[index] - '0');
    ++index;
  }
  if (index == start) return !required;
  out = value;
  return true;
}
[[nodiscard]] bool kitty_letter_final(char ch) {
  switch (ch) {
    case 'A': case 'B': case 'C': case 'D': case 'E': case 'F':
    case 'H': case 'P': case 'Q': case 'R': case 'S': return true;
    default: return false;
  }
}
[[nodiscard]] std::optional<std::uint32_t> parse_csi_1_letter(std::string_view chunk) {
  if (chunk.size() == 3 && kitty_letter_final(chunk[2])) return std::nullopt;
  if (chunk.size() < 6 || !chunk.starts_with("\x1B[1;")) return std::nullopt;
  const std::size_t end = chunk.size();
  std::size_t index = 4;
  std::uint32_t modifier = 0;
  if (!parse_number(chunk, index, end, modifier, true) || modifier == 0) return std::nullopt;
  std::optional<std::uint32_t> event;
  if (index < end && chunk[index] == ':') {
    ++index;
    std::uint32_t value = 0;
    if (!parse_number(chunk, index, end, value, true)) return std::nullopt;
    event = value;
  }
  if (index + 1 != end || !kitty_letter_final(chunk[index])) return std::nullopt;
  return event;
}
[[nodiscard]] std::optional<std::uint32_t> parse_csi_u(std::string_view chunk) {
  if (chunk.size() < 3 || chunk.back() != 'u') return std::nullopt;
  const std::size_t end = chunk.size() - 1;
  std::size_t index = 2;
  std::uint32_t codepoint = 0;
  if (!parse_number(chunk, index, end, codepoint, true)) return std::nullopt;
  if (index < end && chunk[index] == ':') {
    ++index;
    std::uint32_t shifted = 0;
    if (!parse_number(chunk, index, end, shifted, false)) return std::nullopt;
    if (index < end && chunk[index] == ':') {
      ++index;
      std::uint32_t base = 0;
      if (!parse_number(chunk, index, end, base, true)) return std::nullopt;
    }
  }
  std::uint32_t modifier = 1;
  std::optional<std::uint32_t> event;
  if (index < end && chunk[index] == ';') {
    ++index;
    if (index < end && chunk[index] >= '0' && chunk[index] <= '9') {
      if (!parse_number(chunk, index, end, modifier, true)) return std::nullopt;
    } else {
      modifier = 1;
    }
    if (index < end && chunk[index] == ':') {
      ++index;
      std::uint32_t value = 0;
      if (!parse_number(chunk, index, end, value, true)) return std::nullopt;
      event = value;
    }
  }
  if (index < end && chunk[index] == ';') {
    ++index;
    while (index < end) {
      if (chunk[index] == ':') {
        ++index;
        continue;
      }
      std::uint32_t ignored = 0;
      if (!parse_number(chunk, index, end, ignored, true)) return std::nullopt;
    }
  }
  if (index != end || modifier == 0) return std::nullopt;
  return event;
}
[[nodiscard]] std::optional<std::uint32_t> kitty_event_type(std::string_view chunk) {
  if (chunk.size() < 3 || chunk[0] != 0x1B || chunk[1] != '[') return std::nullopt;
  switch (chunk.back()) {
    case 'u': return parse_csi_u(chunk);
    case 'A': case 'B': case 'C': case 'D': case 'E': case 'F':
    case 'H': case 'P': case 'Q': case 'R': case 'S': return parse_csi_1_letter(chunk);
    default: return std::nullopt;
  }
}
[[nodiscard]] bool regex_t(std::string_view chunk) {
  if (!chunk.starts_with("\x1B[") || !chunk.ends_with("t") || chunk.size() < 3) return false;
  for (std::size_t index = 2; index + 1 < chunk.size(); ++index) {
    const char ch = chunk[index];
    if (!((ch >= '0' && ch <= '9') || ch == ';')) return false;
  }
  return true;
}
[[nodiscard]] bool regex_cursor(std::string_view chunk) {
  if (!chunk.starts_with("\x1B[") || !chunk.ends_with("R") || chunk.size() < 5) return false;
  const std::size_t end = chunk.size() - 1;
  std::size_t index = 2;
  const std::size_t first = index;
  while (index < end && chunk[index] >= '0' && chunk[index] <= '9') ++index;
  if (index == first || index >= end || chunk[index] != ';') return false;
  ++index;
  const std::size_t second = index;
  while (index < end && chunk[index] >= '0' && chunk[index] <= '9') ++index;
  return index > second && index == end;
}
[[nodiscard]] bool regex_mode(std::string_view chunk) {
  if (chunk.size() < 4 || !chunk.starts_with("\x1B[")) return false;
  const char prefix = chunk[2];
  if (prefix != '<' && prefix != '>' && prefix != '?') return false;
  const char final = chunk.back();
  if (!((final >= 'A' && final <= 'Z') || (final >= 'a' && final <= 'z'))) return false;
  for (std::size_t index = 3; index + 1 < chunk.size(); ++index) {
    const char ch = chunk[index];
    if (!((ch >= '0' && ch <= '9') || ch == ';')) return false;
  }
  return true;
}
}  // namespace
[[nodiscard]] cppan::Result<bool> isInterruptBurst(std::string_view chunk) {
  return is_interrupt_burst(chunk);
}
[[nodiscard]] cppan::Result<bool> isTerminalReport(std::string_view chunk) {
  if (chunk.starts_with("\x1B[M") && chunk.size() == 6) return true;
  return regex_t(chunk) || regex_cursor(chunk) || regex_mode(chunk);
}
[[nodiscard]] cppan::Result<cppan::Json> interruptEvent(std::string_view chunk) {
  const auto event = kitty_event_type(chunk);
  if (event.has_value() && *event == 3) return cppan::Json::string("release");
  if (event.has_value() && *event == 2) return cppan::Json::string("repeat");
  if (chunk.size() > 1 && is_interrupt_burst(chunk)) return cppan::Json::string("repeat");
  return cppan::Json::string("press");
}
}  // namespace exit_confirm
