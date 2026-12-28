// Port of src.commands.workflow-commands (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module workflow_commands;
namespace workflow_commands {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] bool is_ws_cp(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::optional<char32_t> next_cp(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2
                          : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) { ++index; return static_cast<char32_t>(first); }
  char32_t cp = length == 1 ? static_cast<char32_t>(first)
              : static_cast<char32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t off = 0; off < length; ++off) {
    const unsigned char next = static_cast<unsigned char>(text[index + off]);
    if (off > 0 && (next & 0xC0) != 0x80) { ++index; return static_cast<char32_t>(first); }
    if (off > 0) cp = (cp << 6) | static_cast<char32_t>(next & 0x3F);
  }
  index += length;
  return cp;
}
[[nodiscard]] std::string trim_js(std::string_view text) {
  std::size_t start = 0, end = text.size();
  while (start < end) {
    std::size_t probe = start;
    const auto cp = next_cp(text, probe);
    if (!cp.has_value() || !is_ws_cp(static_cast<std::uint32_t>(*cp))) break;
    start = probe;
  }
  while (end > start) {
    std::size_t begin = end - 1;
    while (begin > start && (static_cast<unsigned char>(text[begin]) & 0xC0) == 0x80) --begin;
    std::size_t probe = begin;
    const auto cp = next_cp(text, probe);
    if (!cp.has_value() || probe != end || !is_ws_cp(static_cast<std::uint32_t>(*cp))) break;
    end = begin;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] bool is_string_eq(const Json& value, std::string_view expected) {
  return value.is_string() && value.as_string() == expected;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> isWorkflowCommand(std::string_view value) {
  return Json::boolean(value == "review" || value == "commit" || value == "handoff");
}
[[nodiscard]] cppan::Result<cppan::Json> workflowPreflight(const cppan::Json& command, std::string_view rawInput, const cppan::Json& state) {
  const std::string target = trim_js(rawInput);
  const bool is_commit = is_string_eq(command, "commit");
  const bool is_review = is_string_eq(command, "review");
  if (is_string_eq(state, "not-repo")) {
    if (is_commit) return Json::string("Not a git repository: /dsh commit needs one.");
    if (is_review && target.empty()) {
      return Json::string("Not a git repository: /dsh review needs one, or pass a path to review files directly.");
    }
    return opaque_undefined();
  }
  if (!is_string_eq(state, "clean")) return opaque_undefined();
  if (is_commit) return Json::string("Nothing to commit: the working tree is clean.");
  if (is_review && target.empty()) {
    return Json::string("Nothing to review: the working tree is clean. Pass a target (a revision, range, or path) or make a change first.");
  }
  return opaque_undefined();
}
}  // namespace workflow_commands
