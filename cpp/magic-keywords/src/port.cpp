// Port of src.tools.magic-keywords (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <limits>
#include <map>
#include <optional>
#include <string>
#include <string_view>
#include <unordered_set>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module magic_keywords;
namespace magic_keywords {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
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
[[nodiscard]] bool is_ascii_letter(char ch) { return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z'); }
[[nodiscard]] bool is_ascii_alnum(char ch) { return is_ascii_letter(ch) || (ch >= '0' && ch <= '9'); }
[[nodiscard]] char ascii_lower(char ch) { return ch >= 'A' && ch <= 'Z' ? static_cast<char>(ch + 32) : ch; }
[[nodiscard]] std::string lower_ascii(std::string_view text) {
  std::string out;
  out.reserve(text.size());
  for (const char ch : text) out.push_back(ascii_lower(ch));
  return out;
}
[[nodiscard]] bool is_letter_number(std::uint32_t cp) {
  if (cp < 0x80) return (cp >= 'A' && cp <= 'Z') || (cp >= 'a' && cp <= 'z') || (cp >= '0' && cp <= '9');
  if (cp == 0xAA || cp == 0xB5 || cp == 0xBA || (cp >= 0xC0 && cp <= 0xFF)) return cp != 0xD7 && cp != 0xF7;
  return (cp >= 0x0100 && cp <= 0x02AF) || (cp >= 0x0370 && cp <= 0x052F) ||
         (cp >= 0x0590 && cp <= 0x074F) || (cp >= 0x0900 && cp <= 0x0E7F) ||
         (cp >= 0x3040 && cp <= 0x30FF) || (cp >= 0x4E00 && cp <= 0x9FFF) ||
         (cp >= 0xAC00 && cp <= 0xD7AF);
}
[[nodiscard]] bool is_left_boundary_char(std::uint32_t cp) {
  return is_letter_number(cp) || cp == '_' || cp == '.' || cp == '/' || cp == '\\' || cp == '-';
}
[[nodiscard]] bool is_right_boundary_char(std::uint32_t cp) {
  return is_letter_number(cp) || cp == '_' || cp == '/' || cp == '\\' || cp == '-';
}
struct MaskScanState {
  long long remaining;
  std::map<std::size_t, std::size_t> no_backtick_after;
};
[[nodiscard]] bool spend_scan(MaskScanState& state) {
  state.remaining -= 1;
  return state.remaining >= 0;
}
[[nodiscard]] std::size_t backtick_run_end(std::string_view text, std::size_t i, std::size_t n) {
  std::size_t j = i;
  while (j < n && text[j] == '`') ++j;
  return j;
}
[[nodiscard]] long long find_backtick_close(std::string_view text, std::size_t from, std::size_t n, std::size_t run_len,
                                            const std::vector<std::uint8_t>& masked, MaskScanState& state) {
  const auto failed = state.no_backtick_after.find(run_len);
  if (failed != state.no_backtick_after.end() && from >= failed->second) return -1;
  std::size_t k = from;
  while (k < n) {
    if (!spend_scan(state)) return -2;
    if (masked[k] != 0) { ++k; continue; }
    if (text[k] == '`') {
      const std::size_t end = backtick_run_end(text, k, n);
      if (end - k == run_len) return static_cast<long long>(end);
      k = end;
      continue;
    }
    ++k;
  }
  const std::size_t existing = failed == state.no_backtick_after.end() ? std::numeric_limits<std::size_t>::max() : failed->second;
  state.no_backtick_after[run_len] = std::min(existing, from);
  return -1;
}
[[nodiscard]] long long find_tag_end(std::string_view text, std::size_t j, std::size_t n) {
  char quote = 0;
  for (std::size_t k = j; k < n; ++k) {
    const char ch = text[k];
    if (quote != 0) {
      if (ch == quote) quote = 0;
      continue;
    }
    if (ch == '"' || ch == '\'') { quote = ch; continue; }
    if (ch == '>') return static_cast<long long>(k);
    if (ch == '<') return -1;
  }
  return -1;
}
[[nodiscard]] bool parse_tag_name(std::string_view text, std::size_t start, std::size_t n, std::string& name,
                                  std::size_t& after) {
  if (start >= n || !is_ascii_letter(text[start])) return false;
  std::size_t pos = start + 1;
  while (pos < n && (is_ascii_alnum(text[pos]) || text[pos] == '-')) ++pos;
  name = std::string(text.substr(start, pos - start));
  after = pos;
  return true;
}
[[nodiscard]] long long find_matching_close(std::string_view text, std::size_t start, std::size_t n,
                                            std::string_view name, const std::vector<std::uint8_t>& masked,
                                            MaskScanState& state) {
  const std::string lower = lower_ascii(name);
  int depth = 1;
  std::size_t k = start;
  while (k < n) {
    if (!spend_scan(state)) return -2;
    if (masked[k] != 0 || text[k] != '<') { ++k; continue; }
    std::size_t m = k + 1;
    bool closing = false;
    if (m < n && text[m] == '/') { closing = true; ++m; }
    std::string candidate;
    std::size_t after = 0;
    if (!parse_tag_name(text, m, n, candidate, after)) { ++k; continue; }
    const long long gt = find_tag_end(text, after, n);
    if (gt < 0) { ++k; continue; }
    if (lower_ascii(candidate) == lower) {
      if (closing) {
        --depth;
        if (depth == 0) return gt + 1;
      } else if (static_cast<std::size_t>(gt) > 0 && text[static_cast<std::size_t>(gt) - 1] != '/') {
        ++depth;
      }
    }
    k = static_cast<std::size_t>(gt) + 1;
  }
  return -1;
}
void mark_range(std::vector<std::uint8_t>& masked, std::size_t from, std::size_t to) {
  for (std::size_t p = from; p < to; ++p) masked[p] = 1;
}
[[nodiscard]] std::size_t mask_tag_at(std::string_view text, std::size_t i, std::size_t n,
                                      std::vector<std::uint8_t>& masked, MaskScanState& state) {
  if (i + 4 <= n && text.substr(i, 4) == "<!--") {
    const std::size_t end = text.find("-->", i + 4);
    const std::size_t stop = end == std::string_view::npos ? n : end + 3;
    mark_range(masked, i, stop);
    return stop;
  }
  std::size_t j = i + 1;
  bool closing = false;
  if (j < n && text[j] == '/') { closing = true; ++j; }
  std::string name;
  std::size_t after = 0;
  if (!parse_tag_name(text, j, n, name, after)) return i;
  const long long gt = find_tag_end(text, after, n);
  if (gt < 0) return i;
  const std::size_t tag_end = static_cast<std::size_t>(gt) + 1;
  const bool self_closing = static_cast<std::size_t>(gt) > 0 && text[static_cast<std::size_t>(gt) - 1] == '/';
  mark_range(masked, i, tag_end);
  if (closing || self_closing) return tag_end;
  const long long close = find_matching_close(text, tag_end, n, name, masked, state);
  if (close < 0) return tag_end;
  mark_range(masked, tag_end, static_cast<std::size_t>(close));
  return static_cast<std::size_t>(close);
}
struct FenceOpen {
  std::string leading;
  std::string marker;
  std::string rest;
};
[[nodiscard]] std::optional<FenceOpen> match_fence_open(std::string_view line) {
  std::size_t pos = 0;
  int spaces = 0;
  while (spaces < 3 && pos < line.size() && line[pos] == ' ') { ++pos; ++spaces; }
  if (pos >= line.size() || (line[pos] != '`' && line[pos] != '~')) return std::nullopt;
  const std::size_t marker_start = pos;
  while (pos < line.size() && (line[pos] == '`' || line[pos] == '~')) ++pos;
  if (pos - marker_start < 3) return std::nullopt;
  FenceOpen open;
  open.leading = std::string(line.substr(0, marker_start));
  open.marker = std::string(line.substr(marker_start, pos - marker_start));
  open.rest = std::string(line.substr(pos));
  return open;
}
[[nodiscard]] std::string mask_non_prose_impl(std::string_view text) {
  if (text.find('`') == std::string_view::npos && text.find('<') == std::string_view::npos &&
      text.find("~~~") == std::string_view::npos) {
    return std::string(text);
  }
  const std::size_t n = text.size();
  std::vector<std::uint8_t> masked(n, 0);
  MaskScanState state{std::max<long long>(100000, static_cast<long long>(n) * 4), {}};
  char fence_char = 0;
  std::size_t fence_len = 0;
  std::size_t line_start = 0;
  while (line_start <= n) {
    std::size_t newline = text.find('\n', line_start);
    if (newline == std::string_view::npos) newline = n;
    const std::string_view line = text.substr(line_start, newline - line_start);
    const auto open = match_fence_open(line);
    if (fence_char != 0) {
      mark_range(masked, line_start, newline);
      if (open.has_value() && open->marker[0] == fence_char && open->marker.size() >= fence_len &&
          trim_ws(open->rest).empty()) {
        fence_char = 0;
        fence_len = 0;
      }
    } else if (open.has_value()) {
      const char ch = open->marker[0];
      if (!(ch == '`' && open->rest.find('`') != std::string::npos)) {
        fence_char = ch;
        fence_len = open->marker.size();
        mark_range(masked, line_start, newline);
      }
    }
    if (newline == n) break;
    line_start = newline + 1;
  }
  std::size_t i = 0;
  while (i < n) {
    if (masked[i] != 0) { ++i; continue; }
    if (text[i] == '`') {
      const std::size_t run_end = backtick_run_end(text, i, n);
      const long long close = find_backtick_close(text, run_end, n, run_end - i, masked, state);
      if (close >= 0) {
        const std::size_t stop = static_cast<std::size_t>(close);
        mark_range(masked, i, stop);
        i = stop;
      } else {
        i = run_end;
      }
      continue;
    }
    if (text[i] == '<') {
      const std::size_t end = mask_tag_at(text, i, n, masked, state);
      i = end > i ? end : i + 1;
      continue;
    }
    ++i;
  }
  std::string out;
  std::size_t cursor = 0;
  while (cursor < n) {
    const std::size_t begin = cursor;
    std::size_t next = cursor;
    const auto cp = decode_utf8(text, next);
    const std::size_t width = !cp.has_value() ? 1 : (*cp > 0xFFFF ? 2 : 1);
    if (!cp.has_value()) next = begin + 1;
    if (masked[begin] != 0) {
      if (cp.has_value() && *cp == '\n') out.push_back('\n');
      else out.append(width, ' ');
    } else {
      out.append(text.substr(begin, next - begin));
    }
    cursor = next;
  }
  return out;
}
[[nodiscard]] bool previous_codepoint(std::string_view text, std::size_t pos, std::uint32_t& cp) {
  if (pos == 0) return false;
  std::size_t start = pos - 1;
  while (start > 0 && (static_cast<unsigned char>(text[start]) & 0xC0) == 0x80) --start;
  std::size_t probe = start;
  const auto decoded = decode_utf8(text, probe);
  if (!decoded.has_value() || probe != pos) {
    cp = static_cast<unsigned char>(text[pos - 1]);
    return true;
  }
  cp = *decoded;
  return true;
}
[[nodiscard]] bool keyword_matches(std::string_view prose, std::string_view keyword) {
  std::size_t pos = 0;
  while (true) {
    const std::size_t found = prose.find(keyword, pos);
    if (found == std::string_view::npos) return false;
    const std::size_t end = found + keyword.size();
    bool ok = true;
    if (found > 0) {
      std::uint32_t prev = 0;
      if (previous_codepoint(prose, found, prev) && is_left_boundary_char(prev)) ok = false;
    }
    if (ok && found >= 2 && prose[found - 2] == ':' && prose[found - 1] == ':') ok = false;
    if (ok && end < prose.size()) {
      std::size_t next_index = end;
      const auto next_cp = decode_utf8(prose, next_index);
      const std::uint32_t cp = next_cp.has_value() ? *next_cp : static_cast<unsigned char>(prose[end]);
      if (is_right_boundary_char(cp)) ok = false;
      else if (cp == '(') ok = false;
      else if (cp == '.') {
        if (next_index < prose.size()) {
          std::size_t probe = next_index;
          const auto after_dot = decode_utf8(prose, probe);
          const std::uint32_t after_cp = after_dot.has_value() ? *after_dot : static_cast<unsigned char>(prose[next_index]);
          if (is_letter_number(after_cp) || after_cp == '_' || after_cp == '-') ok = false;
        }
      }
    }
    if (ok) return true;
    pos = found + 1;
  }
}
constexpr const char* MAGIC_KEYWORDS[] = {"ultrathink", "chillax", "orchestrate", "workflowz", "jevify"};
}  // namespace
[[nodiscard]] cppan::Result<std::string> maskNonProse(std::string_view text) {
  return mask_non_prose_impl(text);
}
[[nodiscard]] cppan::Result<cppan::Json> detectMagicKeywords(std::string_view text, const cppan::Json& enabled) {
  std::unordered_set<std::string> accepted;
  if (enabled.is_array()) {
    for (const Json& item : enabled.as_array()) {
      if (item.is_string()) accepted.insert(item.as_string());
    }
  } else if (enabled.is_string()) {
    // A string is iterable, but its single-character entries never name a keyword.
  } else if (!enabled.is_null()) {
    return cppan::unexpected(type_error("enabled is not iterable"));
  }
  std::vector<std::string> candidates;
  for (const char* keyword : MAGIC_KEYWORDS) {
    if (accepted.find(keyword) == accepted.end()) continue;
    if (text.find(keyword) == std::string_view::npos) continue;
    candidates.emplace_back(keyword);
  }
  if (candidates.empty()) return Json::array();
  const std::string prose = mask_non_prose_impl(text);
  Json::Array found;
  for (const std::string& keyword : candidates) {
    if (keyword_matches(prose, keyword)) found.push_back(Json::string(keyword));
  }
  return Json::array(std::move(found));
}
[[nodiscard]] cppan::Result<cppan::Json> keywordAvailability(const cppan::Json& names) {
  if (names.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'some')"));
  }
  if (!names.is_array()) {
    return cppan::unexpected(type_error("names.some is not a function"));
  }
  bool orchestrate = false;
  bool workflowz = false;
  bool jevify = false;
  for (const Json& item : names.as_array()) {
    if (!item.is_string()) continue;
    const std::string& name = item.as_string();
    if (name == "subagent" || name == "subagent_fork" || name == "task") orchestrate = true;
    if (name == "run_code") workflowz = true;
    if (name == "run_code" || name == "subagent" || name == "subagent_fork") jevify = true;
  }
  Json::Object out;
  out.emplace_back("orchestrate", Json::boolean(orchestrate));
  out.emplace_back("workflowz", Json::boolean(workflowz));
  out.emplace_back("jevify", Json::boolean(jevify));
  return Json::object(std::move(out));
}
}  // namespace magic_keywords
