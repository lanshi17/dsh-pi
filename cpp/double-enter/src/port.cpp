// Port of src.terminal.chat.composer.double-enter (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module double_enter;
namespace double_enter {
namespace {
using cppan::Json;
struct Kitty {
  std::uint32_t codepoint = 0;
  std::uint32_t modifier = 0;
  std::optional<std::uint32_t> event;
};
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
[[nodiscard]] std::optional<Kitty> parse_csi_u(std::string_view chunk) {
  if (chunk.size() < 3 || chunk.back() != 'u') return std::nullopt;
  const std::size_t end = chunk.size() - 1;
  std::size_t index = 2;
  Kitty result;
  if (!parse_number(chunk, index, end, result.codepoint, true)) return std::nullopt;
  if (index < end && chunk[index] == ':') {
    ++index;
    std::uint32_t ignored = 0;
    if (!parse_number(chunk, index, end, ignored, false)) return std::nullopt;
    if (index < end && chunk[index] == ':') {
      ++index;
      if (!parse_number(chunk, index, end, ignored, true)) return std::nullopt;
    }
  }
  std::uint32_t modifier = 1;
  if (index < end && chunk[index] == ';') {
    ++index;
    if (index < end && chunk[index] >= '0' && chunk[index] <= '9') {
      if (!parse_number(chunk, index, end, modifier, true)) return std::nullopt;
    }
    if (index < end && chunk[index] == ':') {
      ++index;
      std::uint32_t event = 0;
      if (!parse_number(chunk, index, end, event, true)) return std::nullopt;
      result.event = event;
    }
  }
  if (index < end && chunk[index] == ';') {
    ++index;
    while (index < end) {
      if (chunk[index] == ':') { ++index; continue; }
      std::uint32_t ignored = 0;
      if (!parse_number(chunk, index, end, ignored, true)) return std::nullopt;
    }
  }
  if (index != end || modifier == 0) return std::nullopt;
  result.modifier = modifier - 1;
  return result;
}
[[nodiscard]] bool letter_final(char ch) {
  switch (ch) {
    case 'A': case 'B': case 'C': case 'D': case 'E': case 'F':
    case 'H': case 'P': case 'Q': case 'R': case 'S': return true;
    default: return false;
  }
}
[[nodiscard]] std::optional<std::uint32_t> letter_codepoint(char ch) {
  switch (ch) {
    case 'A': return 1000; case 'B': return 1001; case 'C': return 1002; case 'D': return 1003;
    case 'E': return 1004; case 'F': return 1005; case 'H': return 1006; case 'P': return 1007;
    case 'Q': return 1008; case 'R': return 1009; case 'S': return 1010;
    default: return std::nullopt;
  }
}
[[nodiscard]] std::optional<Kitty> parse_csi_letter(std::string_view chunk) {
  if (chunk.size() == 3 && letter_final(chunk[2])) {
    const auto cp = letter_codepoint(chunk[2]);
    if (!cp) return std::nullopt;
    return Kitty{*cp, 0, std::nullopt};
  }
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
  if (index + 1 != end || !letter_final(chunk[index])) return std::nullopt;
  const auto cp = letter_codepoint(chunk[index]);
  if (!cp) return std::nullopt;
  return Kitty{*cp, modifier - 1, event};
}
[[nodiscard]] std::optional<Kitty> parse_kitty(std::string_view chunk) {
  if (chunk.size() < 3 || chunk[0] != 0x1B || chunk[1] != '[') return std::nullopt;
  if (chunk.back() == 'u') return parse_csi_u(chunk);
  if (letter_final(chunk.back())) return parse_csi_letter(chunk);
  return std::nullopt;
}
[[nodiscard]] bool matches_enter(std::string_view data) {
  return data == "\r" || data == "\n" || data == "\x1BOM";
}
[[nodiscard]] bool regex_t(std::string_view chunk) {
  if (!chunk.starts_with("\x1B[") || !chunk.ends_with('t') || chunk.size() < 3) return false;
  for (std::size_t i = 2; i + 1 < chunk.size(); ++i) {
    const char ch = chunk[i];
    if (!((ch >= '0' && ch <= '9') || ch == ';')) return false;
  }
  return true;
}
[[nodiscard]] bool regex_cursor(std::string_view chunk) {
  if (!chunk.starts_with("\x1B[") || !chunk.ends_with('R') || chunk.size() < 5) return false;
  const std::size_t end = chunk.size() - 1;
  std::size_t i = 2;
  const std::size_t first = i;
  while (i < end && chunk[i] >= '0' && chunk[i] <= '9') ++i;
  if (i == first || i >= end || chunk[i] != ';') return false;
  ++i;
  const std::size_t second = i;
  while (i < end && chunk[i] >= '0' && chunk[i] <= '9') ++i;
  return i > second && i == end;
}
[[nodiscard]] bool regex_mode(std::string_view chunk) {
  if (chunk.size() < 4 || !chunk.starts_with("\x1B[")) return false;
  if (chunk[2] != '<' && chunk[2] != '>' && chunk[2] != '?') return false;
  const char final = chunk.back();
  if (!((final >= 'A' && final <= 'Z') || (final >= 'a' && final <= 'z'))) return false;
  for (std::size_t i = 3; i + 1 < chunk.size(); ++i) {
    const char ch = chunk[i];
    if (!((ch >= '0' && ch <= '9') || ch == ';')) return false;
  }
  return true;
}
[[nodiscard]] bool is_terminal_report(std::string_view chunk) {
  if (chunk.starts_with("\x1B[M") && chunk.size() == 6) return true;
  return regex_t(chunk) || regex_cursor(chunk) || regex_mode(chunk);
}
[[nodiscard]] Json enter_event(std::string_view event) {
  return Json::object({{"kind", Json::string("enter")}, {"event", Json::string(std::string(event))}});
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> classifyDoubleEnterInput(std::string_view data) {
  const auto kitty = parse_kitty(data);
  if (kitty.has_value()) {
    const std::uint32_t modifiers = kitty->modifier & ~(64u + 128u);
    if (modifiers == 0 && (kitty->codepoint == 13 || kitty->codepoint == 57414)) {
      if (kitty->event.has_value() && *kitty->event == 2) return enter_event("repeat");
      if (kitty->event.has_value() && *kitty->event == 3) return enter_event("release");
      return enter_event("press");
    }
  }
  if (matches_enter(data)) return enter_event("press");
  if (is_terminal_report(data)) return Json::object({{"kind", Json::string("terminal-report")}});
  return Json::object({{"kind", Json::string("other")}});
}
}  // namespace double_enter
