// Port of src.security.rules (ts) as a C++20 module implementation unit; targets C++23.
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
module rules;
namespace rules {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] bool is_ws(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] bool is_control(std::uint32_t cp) { return cp <= 0x1F || (cp >= 0x7F && cp <= 0x9F); }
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
[[nodiscard]] std::string sanitize_rule_text(std::string_view raw) {
  std::size_t start = 0;
  std::size_t cursor = skip_ws(raw, 0);
  bool marker = false;
  if (cursor < raw.size()) {
    if (raw[cursor] == '-' || raw[cursor] == '*' || raw[cursor] == '+') {
      marker = true;
      ++cursor;
    } else {
      const std::size_t digits = cursor;
      while (cursor < raw.size() && raw[cursor] >= '0' && raw[cursor] <= '9') ++cursor;
      if (cursor > digits && cursor < raw.size() && (raw[cursor] == '.' || raw[cursor] == ')')) {
        marker = true;
        ++cursor;
      }
    }
  }
  if (marker) {
    const std::size_t after = skip_ws(raw, cursor);
    if (after > cursor) start = after;
  }
  std::string replaced;
  std::size_t index = start;
  while (index < raw.size()) {
    const std::size_t begin = index;
    const auto cp = decode_utf8(raw, index);
    if (!cp.has_value()) { replaced.push_back(raw[index]); ++index; continue; }
    if (!is_control(*cp)) { replaced.append(raw, begin, index - begin); continue; }
    replaced.push_back(' ');
    while (index < raw.size()) {
      std::size_t next = index;
      const auto next_cp = decode_utf8(raw, next);
      if (!next_cp.has_value() || !is_control(*next_cp)) break;
      index = next;
    }
  }
  std::string collapsed;
  index = 0;
  while (index < replaced.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(replaced, next);
    if (cp.has_value() && is_ws(*cp)) {
      index = next;
      while (index < replaced.size()) {
        std::size_t step = index;
        const auto current = decode_utf8(replaced, step);
        if (!current.has_value() || !is_ws(*current)) break;
        index = step;
      }
      collapsed.push_back(' ');
      continue;
    }
    if (!cp.has_value()) { collapsed.push_back(replaced[index]); ++index; continue; }
    collapsed.append(replaced, index, next - index);
    index = next;
  }
  return trim_ws(collapsed);
}
[[nodiscard]] std::vector<std::string> split_lines(std::string_view content) {
  std::vector<std::string> lines;
  std::size_t start = 0;
  while (start <= content.size()) {
    const std::size_t newline = content.find('\n', start);
    const std::size_t end = newline == std::string_view::npos ? content.size() : newline;
    std::string_view line = content.substr(start, end - start);
    if (!line.empty() && line.back() == '\r') line.remove_suffix(1);
    lines.emplace_back(line);
    if (newline == std::string_view::npos) break;
    start = newline + 1;
  }
  return lines;
}
[[nodiscard]] std::optional<std::string> match_rule_line(std::string_view line) {
  std::size_t cursor = skip_ws(line, 0);
  if (cursor >= line.size()) return std::nullopt;
  if (line[cursor] == '-' || line[cursor] == '*' || line[cursor] == '+') {
    ++cursor;
  } else {
    const std::size_t digits = cursor;
    while (cursor < line.size() && line[cursor] >= '0' && line[cursor] <= '9') ++cursor;
    if (cursor == digits || cursor >= line.size() || (line[cursor] != '.' && line[cursor] != ')')) return std::nullopt;
    ++cursor;
  }
  const std::size_t ws_start = cursor;
  const std::size_t after_ws = skip_ws(line, cursor);
  if (after_ws == ws_start) return std::nullopt;
  if (after_ws < line.size()) return std::string(line.substr(after_ws));
  std::size_t last_start = ws_start;
  std::size_t scan = ws_start;
  while (scan < after_ws) {
    last_start = scan;
    std::size_t next = scan;
    if (!decode_utf8(line, next).has_value()) { ++scan; continue; }
    scan = next;
  }
  return std::string(line.substr(last_start, after_ws - last_start));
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
struct RuleEntry {
  std::string text;
  std::string body;
  std::vector<std::string> when;
  bool conditional = false;
};
[[nodiscard]] RuleEntry parse_rule_entry_text(const std::string& text) {
  RuleEntry entry;
  entry.text = text;
  entry.body = text;
  std::size_t cursor = skip_ws(text, 0);
  if (cursor >= text.size() || text[cursor] != '[') return entry;
  ++cursor;
  if (cursor + 5 > text.size()) return entry;
  for (std::size_t offset = 0; offset < 4; ++offset) {
    unsigned char ch = static_cast<unsigned char>(text[cursor + offset]);
    if (ch >= 'A' && ch <= 'Z') ch = static_cast<unsigned char>(ch + 32);
    if (ch != static_cast<unsigned char>("when"[offset])) return entry;
  }
  cursor += 4;
  if (cursor >= text.size() || text[cursor] != ':') return entry;
  ++cursor;
  const std::size_t ws_start = cursor;
  const std::size_t after_ws = skip_ws(text, cursor);
  std::string capture;
  if (after_ws >= text.size()) return entry;
  if (text[after_ws] == ']') {
    if (after_ws == ws_start) return entry;
    std::size_t last_start = ws_start;
    std::size_t scan = ws_start;
    while (scan < after_ws) {
      last_start = scan;
      std::size_t next = scan;
      if (!decode_utf8(text, next).has_value()) { ++scan; continue; }
      scan = next;
    }
    capture = text.substr(last_start, after_ws - last_start);
    cursor = after_ws;
  } else {
    const std::size_t close = text.find(']', after_ws);
    if (close == std::string::npos || close == after_ws) return entry;
    capture = text.substr(after_ws, close - after_ws);
    cursor = close;
  }
  ++cursor;
  const std::size_t gate_end = skip_ws(text, cursor);
  std::vector<std::string> terms;
  std::size_t term_start = 0;
  while (true) {
    const std::size_t sep = capture.find('|', term_start);
    const std::size_t end = sep == std::string::npos ? capture.size() : sep;
    std::string term = trim_ws(std::string_view(capture).substr(term_start, end - term_start));
    if (!term.empty()) terms.push_back(lowercase_utf8(term));
    if (sep == std::string::npos) break;
    term_start = sep + 1;
  }
  const std::string body = sanitize_rule_text(std::string_view(text).substr(gate_end));
  if (terms.empty() || body.empty()) return entry;
  entry.body = body;
  entry.when = std::move(terms);
  entry.conditional = true;
  return entry;
}
[[nodiscard]] std::vector<RuleEntry> parse_entries(std::string_view content) {
  std::vector<RuleEntry> entries;
  for (const std::string& line : split_lines(content)) {
    const auto matched = match_rule_line(line);
    if (!matched.has_value()) continue;
    const std::string text = sanitize_rule_text(*matched);
    if (text.empty()) continue;
    entries.push_back(parse_rule_entry_text(text));
  }
  return entries;
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_string()) return value->as_string();
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_integer()) return std::to_string(value->as_int());
  if (value->is_number()) return std::to_string(value->as_number());
  if (value->is_object()) {
    const Json* opaque = value->find("$opaque");
    if (opaque != nullptr && opaque->is_string()) return opaque->as_string();
  }
  return "undefined";
}
[[nodiscard]] std::size_t json_array_length(const Json* value) {
  if (value == nullptr) return 0;
  if (value->is_array()) return value->as_array().size();
  if (value->is_string()) {
    std::size_t units = 0;
    std::size_t index = 0;
    while (index < value->as_string().size()) {
      const std::size_t begin = index;
      const auto cp = decode_utf8(value->as_string(), index);
      if (!cp.has_value()) { ++units; continue; }
      units += *cp > 0xFFFF ? 2 : 1;
      if (index == begin) ++index;
    }
    return units;
  }
  return 0;
}
}  // namespace
[[nodiscard]] cppan::Result<std::vector<std::string>> parseRuleLines(std::string_view content) {
  std::vector<std::string> out;
  for (const RuleEntry& entry : parse_entries(content)) out.push_back(entry.text);
  return out;
}
[[nodiscard]] cppan::Result<cppan::Json> parseRuleEntries(std::string_view content) {
  Json::Array out;
  for (const RuleEntry& entry : parse_entries(content)) {
    Json::Object fields;
    fields.emplace_back("text", Json::string(entry.text));
    fields.emplace_back("body", Json::string(entry.body));
    if (entry.conditional) {
      Json::Array terms;
      for (const std::string& term : entry.when) terms.push_back(Json::string(term));
      fields.emplace_back("when", Json::array(std::move(terms)));
    }
    out.push_back(Json::object(std::move(fields)));
  }
  return Json::array(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> ruleBudget(const cppan::Json& set) {
  if (!set.is_object()) {
    if (set.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'all')"));
    return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'all')"));
  }
  const Json* all = get(set, "all");
  if (all == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'all')"));
  if (!all->is_array()) return cppan::unexpected(type_error("set.all is not iterable"));
  double rules_count = 0.0;
  std::size_t bytes = 0;
  for (const Json& rule : all->as_array()) {
    if (!rule.is_object()) {
      if (rule.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'when')"));
    }
    const Json* when = get(rule, "when");
    if (when != nullptr) continue;
    rules_count += 1.0;
    std::string line = "- ";
    line += js_string(get(rule, "body"));
    line.push_back('\n');
    bytes += line.size();
  }
  const bool over = rules_count > 200.0 || bytes > 24000;
  Json::Object out;
  out.emplace_back("rules", Json::real(rules_count));
  out.emplace_back("bytes", Json::real(static_cast<double>(bytes)));
  out.emplace_back("over", Json::boolean(over));
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<std::string> formatRuleList(const cppan::Json& set) {
  if (!set.is_object()) {
    if (set.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'all')"));
    return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'all')"));
  }
  const Json* all = get(set, "all");
  if (all == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'length')"));
  if (json_array_length(all) == 0) return std::string("No rules.");
  const Json* project = get(set, "project");
  if (project == nullptr || !project->is_array()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'map')"));
  }
  const Json* user = get(set, "user");
  if (user == nullptr || !user->is_array()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'map')"));
  }
  std::vector<std::string> lines;
  std::size_t bytes = 0;
  std::size_t omitted = 0;
  const auto emit_scope = [&](const Json& entries, const char* scope) {
    std::size_t index = 0;
    for (const Json& item : entries.as_array()) {
      ++index;
      if (!item.is_object() && item.is_null()) {
        return false;
      }
      std::string line = "[";
      line += scope;
      line += " #";
      line += std::to_string(index);
      line += "] ";
      line += js_string(get(item, "text"));
      const std::size_t size = line.size() + 1;
      if (lines.size() >= 200 || bytes + size > 24000) {
        ++omitted;
        continue;
      }
      lines.push_back(std::move(line));
      bytes += size;
    }
    return true;
  };
  if (!emit_scope(*project, "project")) return cppan::unexpected(type_error("Cannot read properties of null (reading 'text')"));
  if (!emit_scope(*user, "user")) return cppan::unexpected(type_error("Cannot read properties of null (reading 'text')"));
  if (omitted > 0) {
    lines.push_back("… " + std::to_string(omitted) + " more rule" + (omitted == 1 ? "" : "s") +
                    " omitted (show with /dsh rules)");
  }
  std::string out;
  for (std::size_t i = 0; i < lines.size(); ++i) {
    if (i != 0) out.push_back('\n');
    out += lines[i];
  }
  return out;
}
}  // namespace rules
