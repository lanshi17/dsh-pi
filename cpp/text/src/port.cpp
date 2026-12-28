// Port of src.terminal.core.text (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstddef>
#include <string>
#include <string_view>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module text;
namespace text {
namespace {
[[nodiscard]] bool param_byte(unsigned char ch) { return ch >= 0x30 && ch <= 0x3F; }
[[nodiscard]] bool intermediate_byte(unsigned char ch) { return ch >= 0x20 && ch <= 0x2F; }
[[nodiscard]] bool final_byte(unsigned char ch) { return ch >= 0x40 && ch <= 0x7E; }
[[nodiscard]] double token_length(std::string_view line, std::size_t pos, bool& matched) {
  if (pos + 1 >= line.size()) { matched = false; return 0.0; }
  const unsigned char first = static_cast<unsigned char>(line[pos]);
  const unsigned char second = static_cast<unsigned char>(line[pos + 1]);
  bool csi = false, osc = false, c1 = false;
  if (first == 0x1B && second == '[') csi = true;
  else if (first == 0xC2 && second == 0x9B) { csi = true; c1 = true; }
  else if (first == 0x1B && second == ']') osc = true;
  else if (first == 0xC2 && second == 0x9D) { osc = true; c1 = true; }
  if (csi) {
    std::size_t cursor = pos + 2;
    while (cursor < line.size() &&
           param_byte(static_cast<unsigned char>(line[cursor]))) ++cursor;
    while (cursor < line.size() &&
           intermediate_byte(static_cast<unsigned char>(line[cursor]))) ++cursor;
    if (cursor >= line.size() || !final_byte(static_cast<unsigned char>(line[cursor]))) {
      matched = false;
      return 0.0;
    }
    matched = true;
    const double bytes = static_cast<double>(cursor + 1 - pos);
    return c1 ? bytes - 1.0 : bytes;
  }
  if (osc) {
    std::size_t cursor = pos + 2;
    while (cursor < line.size()) {
      if (line[cursor] == '\x07') {
        ++cursor;
        matched = true;
        break;
      }
      if (line[cursor] == '\x1B' && cursor + 1 < line.size() && line[cursor + 1] == '\\') {
        cursor += 2;
        matched = true;
        break;
      }
      ++cursor;
    }
    if (!matched) return 0.0;
    const double bytes = static_cast<double>(cursor - pos);
    return c1 ? bytes - 1.0 : bytes;
  }
  matched = false;
  return 0.0;
}
}  // namespace
[[nodiscard]] cppan::Result<double> skipAnsiSequence(std::string_view line, double index) {
  double start = index;
  if (std::isnan(start)) start = 0.0;
  else if (!std::isinf(start)) start = std::trunc(start);
  const double length = static_cast<double>(line.size());
  if (start < 0.0) {
    start = length + start;
    if (start < 0.0) start = 0.0;
  }
  if (start > length) start = length;
  const std::size_t pos = start <= 0.0 ? 0 : static_cast<std::size_t>(start);
  bool matched = false;
  const double units = token_length(line, pos, matched);
  return index + (matched ? units : 1.0);
}
}  // namespace text
