// Port of src.shared.text.suggest (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module suggest;
namespace suggest {
namespace {
using cppan::Json;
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
[[nodiscard]] std::string trim_ws(std::string_view text) {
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
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] char ascii_lower(char value) {
  return value >= 'A' && value <= 'Z' ? static_cast<char>(value - 'A' + 'a') : value;
}
[[nodiscard]] std::string lower_ascii(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  for (const char ch : text) out.push_back(ascii_lower(ch));
  return out;
}
[[nodiscard]] std::size_t typo_budget(std::size_t length) {
  const std::size_t half = length / 2;
  return std::max<std::size_t>(1, std::min<std::size_t>(3, half));
}
[[nodiscard]] std::size_t bounded_distance(std::string_view left, std::string_view right,
                                           std::size_t limit) {
  const std::size_t length_difference = left.size() > right.size() ? left.size() - right.size()
                                                                   : right.size() - left.size();
  if (length_difference > limit) return limit + 1;
  std::vector<std::size_t> previous(right.size() + 1);
  for (std::size_t index = 0; index <= right.size(); ++index) previous[index] = index;
  for (std::size_t left_index = 1; left_index <= left.size(); ++left_index) {
    std::vector<std::size_t> current;
    current.reserve(right.size() + 1);
    current.push_back(left_index);
    std::size_t row_minimum = left_index;
    for (std::size_t right_index = 1; right_index <= right.size(); ++right_index) {
      const std::size_t substitution =
          previous[right_index - 1] + (left[left_index - 1] == right[right_index - 1] ? 0 : 1);
      const std::size_t insertion = current[right_index - 1] + 1;
      const std::size_t deletion = previous[right_index] + 1;
      const std::size_t value = std::min({substitution, insertion, deletion});
      current.push_back(value);
      row_minimum = std::min(row_minimum, value);
    }
    if (row_minimum > limit) return limit + 1;
    previous = std::move(current);
  }
  return previous[right.size()];
}
[[nodiscard]] std::optional<double> to_number(const Json& value) {
  switch (value.kind()) {
    case Json::Kind::Null: return 0.0;
    case Json::Kind::Bool: return value.as_bool() ? 1.0 : 0.0;
    case Json::Kind::Int:
    case Json::Kind::Real: return value.as_number();
    case Json::Kind::String:
    case Json::Kind::Array:
    case Json::Kind::Object: return std::nullopt;
  }
  return std::nullopt;
}
[[nodiscard]] std::string text_of(const Json& value) {
  if (value.is_string()) return value.as_string();
  if (value.is_null()) return "null";
  if (value.is_bool()) return value.as_bool() ? "true" : "false";
  if (value.is_integer()) return std::to_string(value.as_int());
  return "";
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
}  // namespace
[[nodiscard]] cppan::Result<std::vector<std::string>> closestMatches(std::string_view input,
                                                                     const cppan::Json& candidates,
                                                                     const cppan::Json& limit) {
  const std::string needle = lower_ascii(trim_ws(input));
  if (needle.empty()) return std::vector<std::string>{};
  if (!candidates.is_array()) return cppan::unexpected(type_error("candidates is not iterable"));
  const std::size_t budget = typo_budget(needle.size());
  std::vector<std::string> unique;
  for (const Json& candidate : candidates.as_array()) {
    if (!candidate.is_string()) return cppan::unexpected(type_error("candidate.toLowerCase is not a function"));
    const std::string& name = candidate.as_string();
    if (std::find(unique.begin(), unique.end(), name) == unique.end()) unique.push_back(name);
  }
  struct Scored {
    std::string name;
    std::size_t distance;
  };
  std::vector<Scored> scored;
  for (const std::string& name : unique) {
    const std::string normalized = lower_ascii(name);
    if (normalized == needle) continue;
    const std::size_t distance = bounded_distance(needle, normalized, budget);
    if (distance <= budget) scored.push_back(Scored{name, distance});
  }
  std::sort(scored.begin(), scored.end(), [](const Scored& left, const Scored& right) {
    if (left.distance != right.distance) return left.distance < right.distance;
    return left.name < right.name;
  });
  const auto numeric = to_number(limit);
  const double raw_limit = numeric.has_value() ? *numeric : 2.0;
  const std::size_t count = raw_limit > 1.0 ? static_cast<std::size_t>(std::trunc(raw_limit)) : 1;
  std::vector<std::string> result;
  for (std::size_t index = 0; index < scored.size() && index < count; ++index) {
    result.push_back(scored[index].name);
  }
  return result;
}
[[nodiscard]] cppan::Result<std::string> joinChoices(const cppan::Json& names) {
  if (!names.is_array()) return cppan::unexpected(type_error("names.length is not a value"));
  const auto& items = names.as_array();
  if (items.empty()) return std::string{};
  if (items.size() == 1) return text_of(items[0]);
  std::string out;
  for (std::size_t index = 0; index + 1 < items.size(); ++index) {
    if (index > 0) out += ", ";
    out += text_of(items[index]);
  }
  out += " or ";
  out += text_of(items.back());
  return out;
}
}  // namespace suggest
