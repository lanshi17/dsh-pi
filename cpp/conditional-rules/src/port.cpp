// Port of src.security.conditional-rules (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_set>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module conditional_rules;
namespace conditional_rules {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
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
void append_utf8(std::string& out, std::uint32_t cp) {
  if (cp <= 0x7F) out.push_back(static_cast<char>(cp));
  else if (cp <= 0x7FF) {
    out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else if (cp <= 0xFFFF) {
    out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else {
    out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  }
}
[[nodiscard]] std::uint32_t lower_cp(std::uint32_t cp) {
  if (cp >= 'A' && cp <= 'Z') return cp + 32;
  if ((cp >= 0x00C0 && cp <= 0x00D6) || (cp >= 0x00D8 && cp <= 0x00DE)) return cp + 32;
  if (cp >= 0x0100 && cp <= 0x017E && (cp % 2) == 0) return cp + 1;
  if (cp == 0x0178) return 0x00FF;
  return cp;
}
[[nodiscard]] std::string lowercase_utf8(std::string_view text) {
  std::string out;
  std::size_t index = 0;
  while (index < text.size()) {
    const std::size_t begin = index;
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { out.append(text, begin, index - begin); continue; }
    append_utf8(out, lower_cp(*cp));
  }
  return out;
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_string()) return value->as_string();
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_integer()) return std::to_string(value->as_int());
  if (value->is_number()) return std::to_string(value->as_number());
  return "";
}
[[nodiscard]] std::size_t utf16_length(std::string_view text) {
  std::size_t units = 0;
  std::size_t index = 0;
  while (index < text.size()) {
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { ++units; ++index; continue; }
    units += *cp > 0xFFFF ? 2 : 1;
  }
  return units;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> matchConditionalRules(const cppan::Json& set, std::string_view text) {
  const std::string haystack = lowercase_utf8(text);
  if (haystack.empty()) return Json::array();
  if (!set.is_object()) {
    if (set.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'all')"));
    return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'all')"));
  }
  const Json* all = get(set, "all");
  if (all == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'all')"));
  if (!all->is_array()) return cppan::unexpected(type_error("set.all is not iterable"));
  std::vector<Json> matches;
  std::unordered_set<std::string> seen;
  for (const Json& rule : all->as_array()) {
    if (!rule.is_object()) {
      if (rule.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'when')"));
      continue;
    }
    const Json* when = get(rule, "when");
    if (when == nullptr) continue;
    if (when->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
    if (when->is_string() && utf16_length(when->as_string()) == 0) continue;
    if (!when->is_array()) return cppan::unexpected(type_error("rule.when.find is not a function"));
    if (when->as_array().empty()) continue;
    const std::string key = js_string(get(rule, "text"));
    if (seen.find(key) != seen.end()) continue;
    const Json* matched = nullptr;
    for (const Json& candidate : when->as_array()) {
      const std::string term = js_string(&candidate);
      if (haystack.find(term) != std::string::npos) { matched = &candidate; break; }
    }
    if (matched == nullptr) continue;
    seen.insert(key);
    Json::Object item;
    item.emplace_back("rule", rule);
    item.emplace_back("term", *matched);
    matches.push_back(Json::object(std::move(item)));
    if (matches.size() >= 20) break;
  }
  return Json::array(std::move(matches));
}
}  // namespace conditional_rules
