// Port of src.orchestration.contracts (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module contracts;
namespace contracts {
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
  index += length;
  return cp;
}
[[nodiscard]] std::size_t skip_ws(std::string_view text, std::size_t index) {
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    index = next;
  }
  return index;
}
[[nodiscard]] std::string trim_ws(std::string_view text) {
  const std::size_t start = skip_ws(text, 0);
  std::size_t cursor = start;
  std::size_t end = start;
  while (cursor < text.size()) {
    std::size_t next = cursor;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { end = text.size(); break; }
    if (!is_ws(*cp)) end = next;
    cursor = next;
  }
  return std::string(text.substr(start, end - start));
}
[[nodiscard]] char ascii_lower(char ch) { return ch >= 'A' && ch <= 'Z' ? static_cast<char>(ch + 32) : ch; }
[[nodiscard]] bool ascii_word(unsigned char ch) {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '_';
}
[[nodiscard]] bool ascii_digit(unsigned char ch) { return ch >= '0' && ch <= '9'; }
[[nodiscard]] bool ascii_alnum(unsigned char ch) { return ascii_word(ch) && ch != '_'; }
[[nodiscard]] bool boundary_at(std::string_view text, std::size_t pos) {
  const bool before = pos > 0 && ascii_word(static_cast<unsigned char>(text[pos - 1]));
  const bool after = pos < text.size() && ascii_word(static_cast<unsigned char>(text[pos]));
  return before != after;
}
[[nodiscard]] bool starts_with_bytes(std::string_view text, std::size_t pos, std::string_view literal) {
  return pos + literal.size() <= text.size() && text.substr(pos, literal.size()) == literal;
}
[[nodiscard]] bool starts_with_ci(std::string_view text, std::size_t pos, std::string_view literal) {
  if (pos + literal.size() > text.size()) return false;
  for (std::size_t i = 0; i < literal.size(); ++i) {
    if (ascii_lower(text[pos + i]) != ascii_lower(literal[i])) return false;
  }
  return true;
}
[[nodiscard]] bool contains_word_ci(std::string_view text, std::string_view word) {
  for (std::size_t pos = 0; pos + word.size() <= text.size(); ++pos) {
    if (!starts_with_ci(text, pos, word)) continue;
    if (boundary_at(text, pos) && boundary_at(text, pos + word.size())) return true;
  }
  return false;
}
[[nodiscard]] bool contains_any_word(std::string_view text, std::initializer_list<std::string_view> words) {
  for (const std::string_view word : words) if (contains_word_ci(text, word)) return true;
  return false;
}
[[nodiscard]] std::optional<std::string> match_command(std::string_view goal) {
  if (goal.empty() || goal[0] != '/') return std::nullopt;
  std::size_t pos = 1;
  const std::size_t start = pos;
  while (pos < goal.size()) {
    const unsigned char ch = static_cast<unsigned char>(goal[pos]);
    if (!ascii_word(ch) && ch != '-') break;
    ++pos;
  }
  if (pos == start) return std::nullopt;
  if (pos < goal.size()) {
    std::size_t probe = pos;
    const auto cp = decode_utf8(goal, probe);
    if (!cp.has_value() || !is_ws(*cp)) return std::nullopt;
  }
  return std::string(goal.substr(0, pos));
}
[[nodiscard]] std::vector<std::string> extract_entities(std::string_view goal) {
  std::vector<std::string> entities;
  std::size_t i = 0;
  while (i < goal.size()) {
    std::size_t end = std::string_view::npos;
    if (goal[i] == '#') {
      std::size_t j = i + 1;
      while (j < goal.size() && ascii_digit(static_cast<unsigned char>(goal[j]))) ++j;
      if (j > i + 1) end = j;
    }
    if (end == std::string_view::npos && goal[i] == '`') {
      const std::size_t close = goal.find('`', i + 1);
      if (close != std::string_view::npos && close > i + 1) end = close + 1;
    }
    if (end == std::string_view::npos) {
      std::size_t prefix = 0;
      if (starts_with_bytes(goal, i, "https://")) prefix = 8;
      else if (starts_with_bytes(goal, i, "http://")) prefix = 7;
      if (prefix != 0) {
        std::size_t k = i + prefix;
        bool any = false;
        while (k < goal.size()) {
          std::size_t next = k;
          const auto cp = decode_utf8(goal, next);
          if (!cp.has_value()) { ++k; any = true; continue; }
          if (is_ws(*cp)) break;
          k = next;
          any = true;
        }
        if (any) end = k;
      }
    }
    if (end == std::string_view::npos) {
      const unsigned char first = static_cast<unsigned char>(goal[i]);
      if (ascii_word(first) || first == '/' || first == '-') {
        std::size_t run = i;
        while (run < goal.size()) {
          const unsigned char ch = static_cast<unsigned char>(goal[run]);
          if (!ascii_word(ch) && ch != '/' && ch != '-') break;
          ++run;
        }
        if (run < goal.size() && goal[run] == '.') {
          std::size_t suffix = run + 1;
          while (suffix < goal.size() && ascii_alnum(static_cast<unsigned char>(goal[suffix]))) ++suffix;
          if (suffix > run + 1) end = suffix;
        }
      }
    }
    if (end != std::string_view::npos) {
      entities.emplace_back(goal.substr(i, end - i));
      i = end;
      continue;
    }
    std::size_t next = i;
    if (!decode_utf8(goal, next).has_value()) ++next;
    i = next;
  }
  return entities;
}
[[nodiscard]] std::vector<std::string> extract_constraints(std::string_view goal) {
  static constexpr std::string_view english[] = {"without", "must", "only", "never", "do not", "avoid"};
  static constexpr std::string_view cjk[] = {"不要", "必须", "仅限"};
  std::vector<std::string> constraints;
  std::size_t i = 0;
  while (i < goal.size()) {
    std::optional<std::size_t> keyword_end;
    for (const std::string_view word : english) {
      if (!starts_with_ci(goal, i, word)) continue;
      if (!boundary_at(goal, i) || !boundary_at(goal, i + word.size())) continue;
      keyword_end = i + word.size();
      break;
    }
    if (!keyword_end.has_value()) {
      for (const std::string_view word : cjk) {
        if (starts_with_bytes(goal, i, word)) { keyword_end = i + word.size(); break; }
      }
    }
    if (keyword_end.has_value()) {
      std::size_t tail = *keyword_end;
      while (tail < goal.size()) {
        const char ch = goal[tail];
        if (ch == '.' || ch == ';' || ch == '\n') break;
        std::size_t next = tail;
        const auto cp = decode_utf8(goal, next);
        if (!cp.has_value()) { ++tail; continue; }
        if (*cp == 0x3002) break;
        tail = next;
      }
      constraints.emplace_back(goal.substr(i, tail - i));
      i = tail;
      continue;
    }
    std::size_t next = i;
    if (!decode_utf8(goal, next).has_value()) ++next;
    i = next;
  }
  return constraints;
}
[[nodiscard]] bool category_matches(std::string_view goal, std::initializer_list<std::string_view> english,
                                    std::initializer_list<std::string_view> cjk) {
  if (contains_any_word(goal, english)) return true;
  for (const std::string_view word : cjk) if (goal.find(word) != std::string_view::npos) return true;
  return false;
}
[[nodiscard]] bool question_start(std::string_view goal) {
  static constexpr std::string_view words[] = {"hello", "hi", "explain", "what", "why", "how"};
  for (const std::string_view word : words) {
    if (!starts_with_ci(goal, 0, word)) continue;
    if (boundary_at(goal, word.size())) return true;
  }
  if (starts_with_bytes(goal, 0, "你好") && boundary_at(goal, 6)) return true;
  return false;
}
[[nodiscard]] bool ends_question(std::string_view goal) {
  if (goal.empty()) return false;
  if (goal.back() == '?') return true;
  return goal.size() >= 3 && goal.substr(goal.size() - 3) == "？";
}
[[nodiscard]] Json string_array(const std::vector<std::string>& values) {
  Json::Array out;
  for (const std::string& value : values) out.push_back(Json::string(value));
  return Json::array(std::move(out));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> recognize(std::string_view input) {
  const std::string goal = trim_ws(input);
  const std::optional<std::string> command = match_command(goal);
  const std::vector<std::string> entities = extract_entities(goal);
  const std::vector<std::string> constraints = extract_constraints(goal);
  std::vector<std::string> categories;
  if (category_matches(goal, {"debug", "fix", "error", "failing", "diagnose"}, {"修复", "报错"})) {
    categories.emplace_back("debugging");
  }
  if (category_matches(goal, {"implement", "code", "refactor", "build", "test", "tests", "function"},
                       {"实现", "开发", "重构"})) {
    categories.emplace_back("coding");
  }
  if (category_matches(goal, {"research", "investigate", "compare", "sources", "search"},
                       {"研究", "搜索", "比较"})) {
    categories.emplace_back("research");
  }
  if (category_matches(goal, {"rename", "copy", "delete", "move", "read", "write"}, {"删除", "移动", "读取"})) {
    categories.emplace_back("file_operation");
  }
  if (category_matches(goal, {"plan", "design", "roadmap"}, {"规划", "设计"})) {
    categories.emplace_back("planning");
  }
  const bool workflow_word = contains_any_word(goal, {"workflow", "parallel", "delegate"}) ||
    goal.find("并行") != std::string::npos;
  std::string category;
  if (command.has_value() || categories.size() > 1 || workflow_word) category = "workflow";
  else if (!categories.empty()) category = categories[0];
  else if (ends_question(goal) || question_start(goal)) category = "question";
  else category = "unknown";
  Json::Array capabilities;
  if (command.has_value()) capabilities.push_back(Json::string(*command));
  else for (const std::string& item : categories) capabilities.push_back(Json::string(item));
  const double confidence = command.has_value() ? 1.0 : category == "unknown" ? 0.0 : 0.8;
  const bool tools_needed = !(category == "question" || category == "unknown" || category == "planning");
  const bool delegation_useful = command.has_value() ? *command == "/supervisor" : category == "workflow";
  Json::Object out;
  out.emplace_back("category", Json::string(category));
  out.emplace_back("goal", Json::string(goal));
  out.emplace_back("entities", string_array(entities));
  out.emplace_back("constraints", string_array(constraints));
  out.emplace_back("requiredCapabilities", Json::array(std::move(capabilities)));
  out.emplace_back("confidence", Json::real(confidence));
  out.emplace_back("toolsNeeded", Json::boolean(tools_needed));
  out.emplace_back("delegationUseful", Json::boolean(delegation_useful));
  return Json::object(std::move(out));
}
}  // namespace contracts
