// Port of src.evolution.process (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module process;
namespace process {
namespace {
[[nodiscard]] cppan::PortError command_error(std::string m) { return cppan::PortError{"Error", std::move(m)}; }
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
}  // namespace
[[nodiscard]] cppan::Result<std::vector<std::string>> parseCommandLine(std::string_view command) {
  std::vector<std::string> tokens;
  std::string current;
  char quote = 0;
  bool escaped = false;
  bool started = false;
  std::size_t index = 0;
  while (index < command.size()) {
    const std::size_t begin = index;
    std::uint32_t cp = 0;
    auto decoded = decode_utf8(command, index);
    if (!decoded.has_value()) {
      index = begin + 1;
      cp = static_cast<unsigned char>(command[begin]);
    } else {
      cp = *decoded;
    }
    const std::string_view character = command.substr(begin, index - begin);
    if (escaped) {
      current.append(character);
      escaped = false;
      started = true;
      continue;
    }
    if (character.size() == 1 && character[0] == '\\' && quote != '\'') {
      escaped = true;
      started = true;
      continue;
    }
    if (quote != 0) {
      if (character.size() == 1 && character[0] == quote) quote = 0;
      else current.append(character);
      started = true;
      continue;
    }
    if (character.size() == 1 && (character[0] == '"' || character[0] == '\'')) {
      quote = character[0];
      started = true;
      continue;
    }
    if (is_ws(cp)) {
      if (started) {
        tokens.push_back(std::move(current));
        current.clear();
        started = false;
      }
      continue;
    }
    current.append(character);
    started = true;
  }
  if (escaped) current.push_back('\\');
  if (quote != 0) {
    return cppan::unexpected(command_error(std::string("unterminated ") + quote + " in command: " + std::string(command)));
  }
  if (started) tokens.push_back(std::move(current));
  if (tokens.empty() || tokens.front().empty()) {
    return cppan::unexpected(command_error("command must not be empty"));
  }
  return tokens;
}
}  // namespace process
