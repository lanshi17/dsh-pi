// Port of src.security.rules (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <functional>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
#include "cppan/rules_support.hpp"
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

[[nodiscard]] Json rule_json(const std::string& scope, const RuleEntry& entry,
                             const std::string& file) {
  Json::Object fields;
  fields.emplace_back("scope", Json::string(scope));
  fields.emplace_back("text", Json::string(entry.text));
  fields.emplace_back("body", Json::string(entry.body));
  if (entry.conditional) {
    Json::Array terms;
    for (const std::string& term : entry.when) terms.push_back(Json::string(term));
    fields.emplace_back("when", Json::array(std::move(terms)));
  }
  fields.emplace_back("file", Json::string(file));
  return Json::object(std::move(fields));
}

[[nodiscard]] RuleEntry make_rule_entry(const std::string& text) {
  return parse_rule_entry_text(text);
}

[[nodiscard]] Json rule_object(const std::string& scope, const std::string& text,
                               const std::string& file) {
  return rule_json(scope, make_rule_entry(text), file);
}

[[nodiscard]] std::string read_safely(const std::string& file) {
  try {
    std::error_code ec;
    if (!std::filesystem::exists(file, ec)) return "";
    std::ifstream input(file, std::ios::binary);
    if (!input) return "";
    std::string content((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
    return content;
  } catch (...) {
    return "";
  }
}

[[nodiscard]] std::string join_lines(const std::vector<std::string>& lines) {
  std::string out;
  for (std::size_t i = 0; i < lines.size(); ++i) {
    if (i != 0) out.push_back('\n');
    out += lines[i];
  }
  return out;
}

[[nodiscard]] std::string collapse_blank_runs(const std::string& text) {
  std::string out;
  std::size_t run = 0;
  for (char ch : text) {
    if (ch == '\n') {
      ++run;
      if (run <= 2) out.push_back(ch);
    } else {
      run = 0;
      out.push_back(ch);
    }
  }
  return out;
}

[[nodiscard]] std::string trim_end_ws(std::string value) {
  while (!value.empty()) {
    const char last = value.back();
    if (last == ' ' || last == '\t' || last == '\n' || last == '\r' || last == '\f' || last == '\v') value.pop_back();
    else break;
  }
  return value;
}

void write_remaining(const std::string& file, const std::string& remaining) {
  if (remaining.empty() || remaining == "# dsh-pi rules") {
    std::error_code ec;
    std::filesystem::remove(file, ec);
    return;
  }
  dshfs::write_atomic(file, remaining + "\n");
}

[[nodiscard]] std::string escape_closing_tag_ci(const std::string& text, const std::string& tag) {
  std::string needle = "</" + tag + ">";
  std::string lower = text;
  for (char& ch : lower) if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch + 32);
  std::string needle_lower = needle;
  for (char& ch : needle_lower) if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch + 32);
  std::string out;
  std::size_t cursor = 0;
  while (cursor < text.size()) {
    const std::size_t at = lower.find(needle_lower, cursor);
    if (at == std::string::npos) { out.append(text, cursor, text.size() - cursor); break; }
    out.append(text, cursor, at - cursor);
    out += "<\\/" + tag + ">";
    cursor = at + needle.size();
  }
  return out;
}

[[nodiscard]] std::string rule_scope_string(const Json& scope) {
  if (!scope.is_string()) throw cppan::PortError{"TypeError", "scope must be a string"};
  return scope.as_string();
}

[[nodiscard]] std::optional<std::string> rule_dsh_home(const Json& value) {
  if (value.is_string()) return value.as_string();
  if (value.is_null()) return std::string("");
  if (value.is_object() && value.find("$opaque") != nullptr) {
    const char* env = std::getenv("DSH_HOME");
    return std::string(env != nullptr ? env : "");
  }
  return std::nullopt;
}
[[nodiscard]] std::string rule_file_path(const std::string& scope, const Json& config,
                                         const std::string& cwd, const Json& dsh_home_json,
                                         std::string_view home) {
  const Json* configured = nullptr;
  if (config.is_object()) {
    configured = config.find(scope == "project" ? "projectRulesPath" : "userRulesPath");
  }
  if (configured == nullptr || !configured->is_string()) {
    throw cppan::PortError{"TypeError", "The \"path\" argument must be of type string. Received undefined"};
  }
  const std::string expanded = dshfs::expand_home_path_for(configured->as_string(), home);
  const auto dsh_value = rule_dsh_home(dsh_home_json);
  std::optional<std::string_view> dsh_opt;
  if (dsh_value.has_value()) dsh_opt = std::string_view(*dsh_value);
  return dshfs::store_path_for(scope, cwd, expanded, dsh_opt, home);
}

[[nodiscard]] Json rule_set_from(const std::string& scope, const std::string& file) {
  Json::Array out;
  const std::string content = read_safely(file);
  for (const RuleEntry& entry : parse_entries(content)) out.push_back(rule_json(scope, entry, file));
  return Json::array(std::move(out));
}

[[nodiscard]] Json rule_file_read(const std::string& file, const std::string& scope) {
  return rule_set_from(scope, file);
}

[[nodiscard]] bool rule_file_unreadable_impl(const std::string& file) {
  std::error_code ec;
  const auto status = std::filesystem::status(file, ec);
  if (ec || status.type() == std::filesystem::file_type::not_found) return false;
  try {
    std::ifstream input(file, std::ios::binary);
    if (!input) return true;
    std::string content((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
    (void)content;
    return false;
  } catch (...) {
    return true;
  }
}

[[nodiscard]] std::vector<std::string> parse_rule_line_texts(std::string_view content) {
  std::vector<std::string> out;
  for (const RuleEntry& entry : parse_entries(content)) out.push_back(entry.text);
  return out;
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

[[nodiscard]] cppan::Result<std::string> ruleFilePath(const cppan::Json& scope, const cppan::Json& config, std::string_view cwd, const cppan::Json& dshHome, std::string_view home) {
  try {
    return rule_file_path(rule_scope_string(scope), config, std::string(cwd), dshHome, home);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<cppan::Json> readRuleFile(std::string_view file, const cppan::Json& scope) {
  try {
    return rule_file_read(std::string(file), rule_scope_string(scope));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<bool> ruleFileUnreadable(std::string_view file) {
  return rule_file_unreadable_impl(std::string(file));
}

[[nodiscard]] cppan::Result<cppan::Json> loadRules(const cppan::Json& config, std::string_view cwd, const cppan::Json& dshHome, std::string_view home) {
  try {
    const std::string cwd_text(cwd);
    const std::string project_file = rule_file_path("project", config, cwd_text, dshHome, home);
    const std::string user_file = rule_file_path("user", config, cwd_text, dshHome, home);
    Json project = rule_set_from("project", project_file);
    Json user = rule_set_from("user", user_file);
    Json::Array all;
    for (const Json& entry : project.as_array()) all.push_back(entry);
    for (const Json& entry : user.as_array()) all.push_back(entry);
    Json::Object out;
    out.emplace_back("project", std::move(project));
    out.emplace_back("user", std::move(user));
    out.emplace_back("all", Json::array(std::move(all)));
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<cppan::Json> addRule(const cppan::Json& scope_json, std::string_view raw_text, const cppan::Json& config, std::string_view cwd, const cppan::Json& dshHome, std::string_view home) {
  try {
    const std::string scope = rule_scope_string(scope_json);
    const std::string text = sanitize_rule_text(raw_text);
    if (text.empty()) return cppan::unexpected(type_error("rule text is empty"));
    if (dshfs::utf16_length(text) > 500) return cppan::unexpected(type_error("rule text is longer than 500 characters"));
    const std::string file = rule_file_path(scope, config, std::string(cwd), dshHome, home);
    const std::string raw = read_safely(file);
    const std::vector<std::string> existing = parse_rule_line_texts(raw);
    for (std::size_t i = 0; i < existing.size(); ++i) {
      if (existing[i] == text) {
        Json::Object out;
        out.emplace_back("added", Json::boolean(false));
        out.emplace_back("rule", rule_object(scope, text, file));
        out.emplace_back("index", Json::real(static_cast<double>(i + 1)));
        return Json::object(std::move(out));
      }
    }
    std::vector<std::string> next = existing;
    next.push_back(text);
    std::string content;
    if (trim_ws(raw).empty()) {
      content = "# dsh-pi rules\n\n";
      for (std::size_t i = 0; i < next.size(); ++i) {
        if (i != 0) content.push_back('\n');
        content += "- " + next[i];
      }
      content.push_back('\n');
    } else {
      const bool ends_nl = !raw.empty() && raw.back() == '\n';
      content = raw + (ends_nl ? "" : "\n") + "- " + text + "\n";
    }
    dshfs::write_atomic(file, content);
    Json::Object out;
    out.emplace_back("added", Json::boolean(true));
    out.emplace_back("rule", rule_object(scope, text, file));
    out.emplace_back("index", Json::real(static_cast<double>(next.size())));
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<double> clearRules(const cppan::Json& scope_json, const cppan::Json& config, std::string_view cwd, const cppan::Json& dshHome, std::string_view home) {
  try {
    const std::string scope = rule_scope_string(scope_json);
    const std::string file = rule_file_path(scope, config, std::string(cwd), dshHome, home);
    const std::string raw = read_safely(file);
    if (raw.empty()) return 0.0;
    const std::vector<std::string> lines = split_lines(raw);
    std::vector<std::string> kept;
    for (const std::string& line : lines) if (!match_rule_line(line).has_value()) kept.push_back(line);
    const std::size_t removed = lines.size() - kept.size();
    if (removed == 0) return 0.0;
    const std::string remaining = trim_end_ws(collapse_blank_runs(join_lines(kept)));
    write_remaining(file, remaining);
    return static_cast<double>(removed);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<cppan::Json> removeRule(const cppan::Json& scope_json, double index_value, const cppan::Json& config, std::string_view cwd, const cppan::Json& dshHome, std::string_view home) {
  try {
    const std::string scope = rule_scope_string(scope_json);
    const bool is_int = std::isfinite(index_value) && std::trunc(index_value) == index_value;
    if (!is_int || index_value < 1) return cppan::unexpected(type_error("rule index must be a positive integer"));
    const std::string file = rule_file_path(scope, config, std::string(cwd), dshHome, home);
    const std::string raw = read_safely(file);
    Json::Object out;
    if (raw.empty()) {
      out.emplace_back("removed", Json::boolean(false));
      out.emplace_back("index", Json::real(index_value));
      return Json::object(std::move(out));
    }
    std::vector<std::string> lines = split_lines(raw);
    int seen = 0;
    int target = -1;
    for (std::size_t line = 0; line < lines.size(); ++line) {
      if (!match_rule_line(lines[line]).has_value()) continue;
      ++seen;
      if (static_cast<double>(seen) == index_value) { target = static_cast<int>(line); break; }
    }
    if (target == -1) {
      out.emplace_back("removed", Json::boolean(false));
      out.emplace_back("index", Json::real(index_value));
      return Json::object(std::move(out));
    }
    const std::optional<std::string> captured = match_rule_line(lines[static_cast<std::size_t>(target)]);
    const std::string text = sanitize_rule_text(captured.value_or(""));
    lines.erase(lines.begin() + target);
    const std::string remaining = trim_end_ws(collapse_blank_runs(join_lines(lines)));
    write_remaining(file, remaining);
    out.emplace_back("removed", Json::boolean(true));
    out.emplace_back("rule", rule_object(scope, text, file));
    out.emplace_back("index", Json::real(index_value));
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<cppan::Json> editRule(const cppan::Json& scope_json, double index_value, std::string_view raw_text, const cppan::Json& config, std::string_view cwd, const cppan::Json& dshHome, std::string_view home) {
  try {
    const std::string scope = rule_scope_string(scope_json);
    const bool is_int = std::isfinite(index_value) && std::trunc(index_value) == index_value;
    if (!is_int || index_value < 1) return cppan::unexpected(type_error("rule index must be a positive integer"));
    const std::string text = sanitize_rule_text(raw_text);
    if (text.empty()) return cppan::unexpected(type_error("rule text is empty"));
    if (dshfs::utf16_length(text) > 500) return cppan::unexpected(type_error("rule text is longer than 500 characters"));
    const std::string file = rule_file_path(scope, config, std::string(cwd), dshHome, home);
    const std::string raw = read_safely(file);
    Json::Object out;
    if (raw.empty()) {
      out.emplace_back("updated", Json::boolean(false));
      out.emplace_back("index", Json::real(index_value));
      return Json::object(std::move(out));
    }
    std::vector<std::string> lines = split_lines(raw);
    int seen = 0;
    int target = -1;
    for (std::size_t line = 0; line < lines.size(); ++line) {
      if (!match_rule_line(lines[line]).has_value()) continue;
      ++seen;
      if (static_cast<double>(seen) == index_value) { target = static_cast<int>(line); break; }
    }
    if (target == -1) {
      out.emplace_back("updated", Json::boolean(false));
      out.emplace_back("index", Json::real(index_value));
      return Json::object(std::move(out));
    }
    const std::optional<std::string> captured = match_rule_line(lines[static_cast<std::size_t>(target)]);
    const std::string previous_text = sanitize_rule_text(captured.value_or(""));
    if (previous_text == text) {
      out.emplace_back("updated", Json::boolean(false));
      out.emplace_back("previous", rule_object(scope, previous_text, file));
      out.emplace_back("index", Json::real(index_value));
      return Json::object(std::move(out));
    }
    std::vector<std::string> others;
    for (std::size_t line = 0; line < lines.size(); ++line) {
      if (static_cast<int>(line) == target) continue;
      const std::optional<std::string> found = match_rule_line(lines[line]);
      if (!found.has_value()) continue;
      const std::string candidate = sanitize_rule_text(*found);
      if (!candidate.empty()) others.push_back(candidate);
    }
    if (std::find(others.begin(), others.end(), text) != others.end()) {
      return cppan::unexpected(type_error("rule already exists: " + text));
    }
    lines[static_cast<std::size_t>(target)] = "- " + text;
    dshfs::write_atomic(file, trim_end_ws(collapse_blank_runs(join_lines(lines))) + "\n");
    out.emplace_back("updated", Json::boolean(true));
    out.emplace_back("previous", rule_object(scope, previous_text, file));
    out.emplace_back("rule", rule_object(scope, text, file));
    out.emplace_back("index", Json::real(index_value));
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<std::string> formatRulesSection(const cppan::Json& set) {
  if (!set.is_object()) {
    if (set.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'all')"));
    return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'all')"));
  }
  const Json* all = get(set, "all");
  if (all == nullptr || !all->is_array()) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'every')"));
  bool any_unconditional = false;
  for (const Json& rule : all->as_array()) {
    if (get(rule, "when") == nullptr) any_unconditional = true;
  }
  if (!any_unconditional) return std::string("");
  std::vector<std::string> body;
  std::vector<std::string> sections;
  int accepted = 0;
  std::size_t bytes = 0;
  int omitted = 0;
  auto emit = [&](const Json& rule) -> bool {
    const Json* when = get(rule, "when");
    if (when != nullptr) return false;
    const Json* body_field = get(rule, "body");
    std::string rule_body = body_field != nullptr && body_field->is_string() ? body_field->as_string() : "";
    const std::string line = "- " + escape_closing_tag_ci(rule_body, "dsh-pi-rules");
    const std::size_t size = line.size() + 1;
    if (accepted >= 200 || (accepted > 0 && bytes + size > 24000)) {
      ++omitted;
      return false;
    }
    sections.push_back(line);
    ++accepted;
    bytes += size;
    return true;
  };
  const Json* project = get(set, "project");
  const Json* user = get(set, "user");
  auto has_unconditional = [](const Json* list) {
    if (list == nullptr || !list->is_array()) return false;
    for (const Json& rule : list->as_array()) if (get(rule, "when") == nullptr) return true;
    return false;
  };
  if (has_unconditional(project)) {
    body.push_back("");
    body.push_back("Project rules (this workspace):");
    for (const Json& rule : project->as_array()) emit(rule);
    for (const std::string& section : sections) body.push_back(section);
    sections.clear();
  }
  if (has_unconditional(user)) {
    body.push_back("");
    body.push_back("User rules (everywhere):");
    for (const Json& rule : user->as_array()) emit(rule);
    for (const std::string& section : sections) body.push_back(section);
    sections.clear();
  }
  if (omitted > 0) {
    body.push_back("");
    body.push_back("- " + std::to_string(omitted) + " more rule" + (omitted == 1 ? "" : "s") + " omitted from this prompt; show them with /dsh rules.");
  }
  std::string sections_joined;
  for (std::size_t i = 0; i < body.size(); ++i) {
    if (i != 0) sections_joined.push_back('\n');
    sections_joined += body[i];
  }
  const auto tmpl = dshfs::read_prompt_template("rules");
  if (!tmpl.has_value()) return cppan::unexpected(cppan::PortError{"Error", "dsh-pi: packaged prompt prompts/rules.md is missing"});
  return dshfs::replace_all_text(*tmpl, "{{sections}}", sections_joined);
}

void hash_json_value(const cppan::Json& value, std::uint64_t& hash) {
  auto mix = [&](std::uint64_t part) { hash ^= part + 0x9e3779b97f4a7c15ULL + (hash << 6) + (hash >> 2); };
  mix(static_cast<std::uint64_t>(value.kind()));
  if (value.is_null()) return;
  if (value.is_bool()) { mix(value.as_bool() ? 1ULL : 0ULL); return; }
  if (value.is_number()) { const double number = value.as_number(); std::uint64_t bits = 0; std::memcpy(&bits, &number, sizeof(bits)); mix(bits); return; }
  if (value.is_string()) { mix(std::hash<std::string_view>{}(value.as_string())); return; }
  if (value.is_array()) { mix(value.as_array().size()); for (const cppan::Json& item : value.as_array()) hash_json_value(item, hash); return; }
  if (value.is_object()) { mix(value.as_object().size()); for (const auto& [key, item] : value.as_object()) { mix(std::hash<std::string_view>{}(key)); hash_json_value(item, hash); } }
}
void hash_text_value(std::string_view text, std::uint64_t& hash) {
  const std::uint64_t part = std::hash<std::string_view>{}(text);
  hash ^= part + 0x9e3779b97f4a7c15ULL + (hash << 6) + (hash >> 2);
}
[[nodiscard]] std::string_view ruleFilePathFast(const cppan::Json& scope, const cppan::Json& config, std::string_view cwd, const cppan::Json& dshHome, std::string_view home) {
  static thread_local std::string storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_json_value(scope, hash); hash_json_value(config, hash); hash_text_value(cwd, hash); hash_json_value(dshHome, hash); hash_text_value(home, hash);
  if (cached && cached_hash == hash) return storage;
  auto built = ruleFilePath(scope, config, cwd, dshHome, home); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return storage;
}
[[nodiscard]] const cppan::Json* readRuleFileFast(std::string_view file, const cppan::Json& scope) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_text_value(file, hash); hash_json_value(scope, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = readRuleFile(file, scope); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] bool ruleFileUnreadableFast(std::string_view file) {
  static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false; static thread_local bool cached_result = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_text_value(file, hash);
  if (cached && cached_hash == hash) return cached_result;
  auto built = ruleFileUnreadable(file); if (!built.has_value()) throw built.error();
  cached_result = *built; cached_hash = hash; cached = true; return cached_result;
}
[[nodiscard]] const std::vector<std::string>* parseRuleLinesFast(std::string_view content) {
  static const std::vector<std::string> empty;
  if (content.empty()) return &empty;
  static thread_local std::vector<std::string> storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_text_value(content, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = parseRuleLines(content); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] const cppan::Json* parseRuleEntriesFast(std::string_view content) {
  if (content.empty()) { static const cppan::Json value = cppan::Json::array(); return &value; }
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_text_value(content, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = parseRuleEntries(content); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] const cppan::Json* loadRulesFast(const cppan::Json& config, std::string_view cwd, const cppan::Json& dshHome, std::string_view home) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_json_value(config, hash); hash_text_value(cwd, hash); hash_json_value(dshHome, hash); hash_text_value(home, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = loadRules(config, cwd, dshHome, home); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] const cppan::Json* addRuleFast(const cppan::Json& scope, std::string_view rawText, const cppan::Json& config, std::string_view cwd, const cppan::Json& dshHome, std::string_view home) {
  static thread_local cppan::Json storage; auto built = addRule(scope, rawText, config, cwd, dshHome, home); if (!built.has_value()) throw built.error(); storage = std::move(*built); return &storage;
}
[[nodiscard]] double clearRulesFast(const cppan::Json& scope, const cppan::Json& config, std::string_view cwd, const cppan::Json& dshHome, std::string_view home) {
  auto built = clearRules(scope, config, cwd, dshHome, home); if (!built.has_value()) throw built.error(); return *built;
}
[[nodiscard]] const cppan::Json* removeRuleFast(const cppan::Json& scope, double index, const cppan::Json& config, std::string_view cwd, const cppan::Json& dshHome, std::string_view home) {
  static thread_local cppan::Json storage; auto built = removeRule(scope, index, config, cwd, dshHome, home); if (!built.has_value()) throw built.error(); storage = std::move(*built); return &storage;
}
[[nodiscard]] const cppan::Json* editRuleFast(const cppan::Json& scope, double index, std::string_view rawText, const cppan::Json& config, std::string_view cwd, const cppan::Json& dshHome, std::string_view home) {
  static thread_local cppan::Json storage; auto built = editRule(scope, index, rawText, config, cwd, dshHome, home); if (!built.has_value()) throw built.error(); storage = std::move(*built); return &storage;
}
[[nodiscard]] const cppan::Json* ruleBudgetFast(const cppan::Json& set) {
  static thread_local cppan::Json storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_json_value(set, hash);
  if (cached && cached_hash == hash) return &storage;
  auto built = ruleBudget(set); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return &storage;
}
[[nodiscard]] std::string_view formatRuleListFast(const cppan::Json& set) {
  if (set.is_object()) { bool empty = true; for (const char* key : {"project", "user", "all"}) { const cppan::Json* arr = set.find(key); if (arr != nullptr && arr->is_array() && !arr->as_array().empty()) empty = false; } if (empty) return "No rules."; }
  static thread_local std::string storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_json_value(set, hash);
  if (cached && cached_hash == hash) return storage;
  auto built = formatRuleList(set); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return storage;
}
[[nodiscard]] std::string_view formatRulesSectionFast(const cppan::Json& set) {
  static thread_local std::string storage; static thread_local std::uint64_t cached_hash = 0; static thread_local bool cached = false;
  std::uint64_t hash = 1469598103934665603ULL; hash_json_value(set, hash);
  if (cached && cached_hash == hash) return storage;
  auto built = formatRulesSection(set); if (!built.has_value()) throw built.error();
  storage = std::move(*built); cached_hash = hash; cached = true; return storage;
}
}  // namespace rules
