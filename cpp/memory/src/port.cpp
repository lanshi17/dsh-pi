// Port of src.tools.memory.memory (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <chrono>
#include <cerrno>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <iterator>
#include <unordered_set>
#include <cstdio>
#include <ctime>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
#include "cppan/memory_support.hpp"
module memory;
namespace memory {
namespace {
using cppan::Json;
constexpr std::size_t MAX_STORED_ENTRIES = 500;
constexpr std::size_t MAX_PROMPT_ENTRIES = 100;
constexpr std::size_t MAX_PROMPT_BYTES = 12000;
constexpr std::size_t MAX_VECTOR_MATCHES = 5;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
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
[[nodiscard]] std::string trim_end_ws(std::string_view text) {
  std::size_t cursor = 0;
  std::size_t end = 0;
  while (cursor < text.size()) {
    std::size_t next = cursor;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { ++cursor; end = cursor; continue; }
    if (!is_ws(*cp)) end = next;
    cursor = next;
  }
  return std::string(text.substr(0, end));
}
[[nodiscard]] std::string lower_utf8(std::string_view text) {
  std::string out;
  std::size_t index = 0;
  while (index < text.size()) {
    const std::size_t begin = index;
    const auto cp = decode_utf8(text, index);
    if (!cp.has_value()) { out.append(text, begin, index - begin); continue; }
    std::uint32_t lowered = *cp;
    if (lowered >= 'A' && lowered <= 'Z') lowered += 32;
    else if ((lowered >= 0xC0 && lowered <= 0xD6) || (lowered >= 0xD8 && lowered <= 0xDE)) lowered += 32;
    else if (lowered >= 0x0100 && lowered <= 0x017E && (lowered % 2) == 0) lowered += 1;
    else if (lowered == 0x0178) lowered = 0x00FF;
    append_utf8(out, lowered);
  }
  return out;
}
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value > 0 ? "Infinity" : "-Infinity";
  if (value == 0.0) return "0";
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), value);
  if (result.ec == std::errc()) return std::string(buffer, result.ptr);
  return "NaN";
}
[[nodiscard]] std::string js_value_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_string()) return value->as_string();
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_integer()) return std::to_string(value->as_int());
  if (value->is_number()) return js_number(value->as_number());
  if (value->is_array()) {
    std::string out;
    bool first = true;
    for (const Json& item : value->as_array()) {
      if (!first) out.push_back(',');
      first = false;
      if (item.is_null()) continue;
      out += js_value_string(&item);
    }
    return out;
  }
  return "[object Object]";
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
[[nodiscard]] std::vector<std::string> split_query_terms(std::string_view query) {
  std::vector<std::string> terms;
  std::size_t index = 0;
  while (index < query.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(query, next);
    if (cp.has_value() && is_ws(*cp)) { index = next; continue; }
    if (!cp.has_value()) { ++index; continue; }
    const std::size_t start = index;
    index = next;
    while (index < query.size()) {
      std::size_t probe = index;
      const auto current = decode_utf8(query, probe);
      if (!current.has_value()) { ++index; continue; }
      if (is_ws(*current)) break;
      index = probe;
    }
    terms.emplace_back(query.substr(start, index - start));
  }
  return terms;
}
[[nodiscard]] bool is_leap(int year) { return (year % 4 == 0 && year % 100 != 0) || year % 400 == 0; }
[[nodiscard]] int days_in_month(int year, int month) {
  static constexpr int days[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  if (month < 1 || month > 12) return 0;
  if (month == 2 && is_leap(year)) return 29;
  return days[month - 1];
}
[[nodiscard]] long long days_from_civil(int year, int month, int day) {
  long long y = year;
  const long long m = month;
  y -= m <= 2;
  const long long era = (y >= 0 ? y : y - 399) / 400;
  const unsigned yoe = static_cast<unsigned>(y - era * 400);
  const unsigned doy = static_cast<unsigned>((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + day - 1);
  const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + static_cast<long long>(doe) - 719468;
}
[[nodiscard]] std::string format_iso_utc(long long total_ms) {
  long long seconds = total_ms / 1000;
  long long millis = total_ms % 1000;
  if (millis < 0) { millis += 1000; --seconds; }
  const std::time_t time = static_cast<std::time_t>(seconds);
  std::tm utc{};
  gmtime_r(&time, &utc);
  char buffer[64];
  std::snprintf(buffer, sizeof(buffer), "%04d-%02d-%02dT%02d:%02d:%02d.%03lldZ",
                utc.tm_year + 1900, utc.tm_mon + 1, utc.tm_mday, utc.tm_hour, utc.tm_min, utc.tm_sec, millis);
  return std::string(buffer);
}
[[nodiscard]] bool read_int(std::string_view text, std::size_t& pos, std::size_t count, int& out) {
  if (pos + count > text.size()) return false;
  int value = 0;
  for (std::size_t i = 0; i < count; ++i) {
    const char ch = text[pos + i];
    if (ch < '0' || ch > '9') return false;
    value = value * 10 + (ch - '0');
  }
  pos += count;
  out = value;
  return true;
}
[[nodiscard]] std::optional<std::string> parse_date_iso(std::string_view text) {
  std::size_t pos = 0;
  int year = 0, month = 0, day = 0;
  if (!read_int(text, pos, 4, year)) return std::nullopt;
  if (pos >= text.size() || text[pos] != '-') return std::nullopt;
  ++pos;
  if (!read_int(text, pos, 2, month)) return std::nullopt;
  if (pos >= text.size() || text[pos] != '-') return std::nullopt;
  ++pos;
  if (!read_int(text, pos, 2, day)) return std::nullopt;
  if (month < 1 || month > 12 || day < 1 || day > days_in_month(year, month)) return std::nullopt;
  long long days = days_from_civil(year, month, day);
  if (pos == text.size()) {
    return format_iso_utc(days * 86400000LL);
  }
  const char separator = text[pos];
  if (separator != 'T' && separator != 't' && separator != ' ') return std::nullopt;
  ++pos;
  int hour = 0, minute = 0, second = 0;
  if (!read_int(text, pos, 2, hour)) return std::nullopt;
  if (pos >= text.size() || text[pos] != ':') return std::nullopt;
  ++pos;
  if (!read_int(text, pos, 2, minute)) return std::nullopt;
  if (pos >= text.size() || text[pos] != ':') return std::nullopt;
  ++pos;
  if (!read_int(text, pos, 2, second)) return std::nullopt;
  if (hour > 23 || minute > 59 || second > 59) return std::nullopt;
  int millis = 0;
  if (pos < text.size() && text[pos] == '.') {
    ++pos;
    const std::size_t digits_start = pos;
    int factor = 100;
    while (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') {
      if (pos - digits_start < 3 && factor >= 1) {
        millis += (text[pos] - '0') * factor;
        factor /= 10;
      }
      ++pos;
    }
    if (pos == digits_start) return std::nullopt;
  }
  bool has_zone = false;
  int offset_minutes = 0;
  if (pos < text.size()) {
    if (text[pos] == 'Z' || text[pos] == 'z') {
      ++pos;
      has_zone = true;
    } else if (text[pos] == '+' || text[pos] == '-') {
      const int sign = text[pos] == '+' ? 1 : -1;
      ++pos;
      int offset_hour = 0, offset_minute = 0;
      if (!read_int(text, pos, 2, offset_hour)) return std::nullopt;
      if (pos < text.size() && text[pos] == ':') {
        ++pos;
        if (!read_int(text, pos, 2, offset_minute)) return std::nullopt;
      } else if (pos + 2 <= text.size()) {
        if (!read_int(text, pos, 2, offset_minute)) return std::nullopt;
      }
      if (offset_hour > 23 || offset_minute > 59) return std::nullopt;
      offset_minutes = sign * (offset_hour * 60 + offset_minute);
      has_zone = true;
    } else {
      return std::nullopt;
    }
  }
  if (pos != text.size()) return std::nullopt;
  const long long local_ms = days * 86400000LL + hour * 3600000LL + minute * 60000LL + second * 1000LL + millis;
  if (has_zone) return format_iso_utc(local_ms - static_cast<long long>(offset_minutes) * 60000LL);
  std::tm local{};
  local.tm_year = year - 1900;
  local.tm_mon = month - 1;
  local.tm_mday = day;
  local.tm_hour = hour;
  local.tm_min = minute;
  local.tm_sec = second;
  local.tm_isdst = -1;
  const std::time_t epoch = std::mktime(&local);
  if (epoch == static_cast<std::time_t>(-1)) return std::nullopt;
  return format_iso_utc(static_cast<long long>(epoch) * 1000LL + millis);
}
struct RowData {
  const Json* entry;
  std::size_t index;
};
[[nodiscard]] cppan::Result<std::vector<RowData>> list_memory_impl(const Json& set, const Json& options) {
  if (options.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'query')"));
  }
  const Json* query_field = get(options, "query");
  std::string query;
  if (query_field != nullptr && query_field->is_string()) query = query_field->as_string();
  const std::vector<std::string> terms = split_query_terms(lower_utf8(trim_ws(query)));
  if (set.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'project')"));
  }
  const Json* scope_field = get(options, "scope");
  std::vector<RowData> rows;
  const auto append = [&](const Json* entries, const char* scope_name) -> bool {
    if (scope_field != nullptr) {
      if (scope_field->is_null() || !scope_field->is_string() || scope_field->as_string() != scope_name) return true;
    }
    if (entries == nullptr || !entries->is_array()) return false;
    const Json::Array& list = entries->as_array();
    for (std::size_t at = list.size(); at > 0; --at) {
      const Json& entry = list[at - 1];
      if (!terms.empty()) {
        const Json* text = get(entry, "text");
        const std::string haystack = lower_utf8(text != nullptr && text->is_string() ? text->as_string() : js_value_string(text));
        bool all = true;
        for (const std::string& term : terms) {
          if (haystack.find(term) == std::string::npos) { all = false; break; }
        }
        if (!all) continue;
      }
      rows.push_back(RowData{&entry, list.size() - at + 1});
    }
    return true;
  };
  const Json* project = get(set, "project");
  const Json* user = get(set, "user");
  if (project == nullptr || !project->is_array()) return cppan::unexpected(type_error("set.project is not iterable"));
  if (!append(project, "project")) return cppan::unexpected(type_error("set.project is not iterable"));
  if (user == nullptr || !user->is_array()) return cppan::unexpected(type_error("set.user is not iterable"));
  if (!append(user, "user")) return cppan::unexpected(type_error("set.user is not iterable"));
  return rows;
}
[[nodiscard]] std::string format_related_line(const Json& match, const Json& entry, std::size_t index) {
  const Json* at = get(entry, "at");
  std::string date;
  if (!(at != nullptr && at->is_string() && at->as_string().empty())) {
    const std::string at_text = js_value_string(at);
    date = " " + at_text.substr(0, 10);
  }
  const Json* score = get(match, "score");
  char score_buffer[64];
  std::snprintf(score_buffer, sizeof(score_buffer), "%.2f", score != nullptr && score->is_number() ? score->as_number() : 0.0);
  return "[" + js_value_string(get(entry, "scope")) + " #" + std::to_string(index) + "]" + date + " " +
    js_value_string(get(entry, "text")) + " · similarity " + score_buffer;
}
[[nodiscard]] cppan::Result<std::string> format_memory_list_impl(const Json& set, const Json& options) {
  const auto row_result = list_memory_impl(set, options);
  if (!row_result.has_value()) return cppan::unexpected(row_result.error());
  const std::vector<RowData>& rows = *row_result;
  const Json* query_field = get(options, "query");
  const std::string filter = trim_ws(query_field != nullptr && query_field->is_string() ? query_field->as_string() : "");
  std::vector<const Json*> lexical;
  for (const RowData& row : rows) lexical.push_back(row.entry);
  std::vector<const Json*> related;
  const Json* related_field = get(options, "related");
  if (related_field != nullptr && related_field->is_array()) {
    for (const Json& match : related_field->as_array()) {
      const Json* entry = get(match, "entry");
      if (std::find(lexical.begin(), lexical.end(), entry) != lexical.end()) continue;
      related.push_back(&match);
      if (related.size() >= MAX_VECTOR_MATCHES) break;
    }
  }
  const Json* warning_field = get(options, "vectorWarning");
  const bool has_warning = warning_field != nullptr;
  if (rows.empty() && related.empty()) {
    const std::string empty = filter.empty() ? "No memory yet." : "No memory matches \"" + filter + "\".";
    return has_warning ? empty + "\nVector search unavailable: " + js_value_string(warning_field) : empty;
  }
  std::vector<std::string> lines;
  if (rows.empty()) lines.push_back("No exact matches for \"" + filter + "\"; semantically related memory:");
  else if (!filter.empty()) {
    lines.push_back(std::to_string(rows.size()) + " match" + (rows.size() == 1 ? "" : "es") + " for \"" + filter + "\":");
  }
  std::size_t bytes = 0;
  std::size_t omitted = 0;
  const auto push = [&](const std::string& line) {
    const std::size_t size = line.size() + 1;
    if (lines.size() >= MAX_PROMPT_ENTRIES || bytes + size > MAX_PROMPT_BYTES) {
      ++omitted;
      return;
    }
    lines.push_back(line);
    bytes += size;
  };
  for (const RowData& row : rows) {
    const Json* at = get(*row.entry, "at");
    std::string date;
    if (!(at != nullptr && at->is_string() && at->as_string().empty())) {
      const std::string at_text = js_value_string(at);
      date = " " + at_text.substr(0, 10);
    }
    push("[" + js_value_string(get(*row.entry, "scope")) + " #" + std::to_string(row.index) + "]" + date + " " +
         js_value_string(get(*row.entry, "text")));
  }
  if (omitted > 0) lines.push_back("… " + std::to_string(omitted) + " more entries omitted; narrow the list with a scope filter.");
  if (!related.empty()) {
    std::vector<std::string> rendered;
    for (const Json* match : related) {
      const Json* entry = get(*match, "entry");
      if (entry == nullptr || entry->is_null()) continue;
      const Json* scope_ptr = get(*entry, "scope");
      const bool is_project = scope_ptr != nullptr && scope_ptr->is_string() && scope_ptr->as_string() == "project";
      const Json* entries_field = is_project ? get(set, "project") : get(set, "user");
      if (entries_field == nullptr || !entries_field->is_array()) continue;
      long long found = -1;
      const Json::Array& entries = entries_field->as_array();
      for (std::size_t at = 0; at < entries.size(); ++at) {
        if (&entries[at] == entry) { found = static_cast<long long>(at); break; }
      }
      if (found < 0) continue;
      rendered.push_back(format_related_line(*match, *entry, entries.size() - static_cast<std::size_t>(found)));
    }
    if (!rendered.empty()) {
      lines.push_back("");
      const Json* label = get(options, "vectorLabel");
      const std::string label_text = label != nullptr && !label->is_null() ? js_value_string(label) : "vector";
      lines.push_back("Semantically related (" + label_text + "):");
      for (std::string& line : rendered) lines.push_back(std::move(line));
    }
  }
  if (has_warning) {
    lines.push_back("");
    lines.push_back("Vector search unavailable: " + js_value_string(warning_field));
  }
  std::string out;
  for (std::size_t i = 0; i < lines.size(); ++i) {
    if (i != 0) out.push_back('\n');
    out += lines[i];
  }
  return out;
}
[[nodiscard]] cppan::Result<std::string> format_memory_export_impl(const Json& set, const Json& scope) {
  std::vector<Json> scopes;
  if (scope.is_null()) scopes.push_back(Json::null());
  else if (scope.is_string()) scopes.push_back(scope);
  else scopes.push_back(scope);
  std::vector<std::string> lines = {"# dsh-pi memory export", ""};
  std::size_t total = 0;
  for (const Json& current : scopes) {
    const bool is_project = current.is_string() && current.as_string() == "project";
    const Json* entries = nullptr;
    if (set.is_null()) {
      return cppan::unexpected(type_error(is_project ? "Cannot read properties of null (reading 'project')"
                                                    : "Cannot read properties of null (reading 'user')"));
    }
    entries = get(set, is_project ? "project" : "user");
    if (entries == nullptr || !entries->is_array()) {
      return cppan::unexpected(type_error("memory entries is not iterable"));
    }
    const std::string title = js_value_string(&current);
    lines.push_back("## " + title);
    lines.push_back("");
    if (entries->as_array().empty()) {
      lines.push_back("(empty)");
    } else {
      for (const Json& entry : entries->as_array()) {
        const Json* at = get(entry, "at");
        const std::string at_text = at != nullptr && at->is_string() && at->as_string().empty() ? "unknown" : js_value_string(at);
        lines.push_back("- [" + at_text + "] " + js_value_string(get(entry, "text")));
        ++total;
      }
    }
    lines.push_back("");
  }
  if (total == 0) {
    lines.push_back("(no memory)");
    lines.push_back("");
  }
  std::string joined;
  for (std::size_t i = 0; i < lines.size(); ++i) {
    if (i != 0) joined.push_back('\n');
    joined += lines[i];
  }
  return trim_end_ws(joined) + "\n";
}
[[nodiscard]] std::vector<Json> parse_memory_export_impl(std::string_view content) {
  std::vector<Json> entries;
  std::string scope = "project";
  const std::vector<std::string> lines = split_lines(content);
  for (const std::string& line : lines) {
    const std::string trimmed = trim_ws(line);
    if (trimmed.starts_with("##")) {
      std::size_t pos = 2;
      const std::size_t after_ws = skip_ws(trimmed, pos);
      if (after_ws > pos) {
        pos = after_ws;
        for (const char* candidate : {"project", "user"}) {
          const std::string_view word(candidate);
          if (pos + word.size() == trimmed.size()) {
            bool same = true;
            for (std::size_t i = 0; i < word.size(); ++i) {
              char ch = trimmed[pos + i];
              if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch + 32);
              if (ch != word[i]) { same = false; break; }
            }
            if (same) { scope = candidate; break; }
          }
        }
      }
      continue;
    }
    std::size_t pos = skip_ws(line, 0);
    if (pos >= line.size() || (line[pos] != '-' && line[pos] != '*' && line[pos] != '+')) continue;
    ++pos;
    const std::size_t ws_start = pos;
    pos = skip_ws(line, pos);
    if (pos == ws_start) continue;
    std::string bracket;
    std::string text_raw;
    if (pos < line.size() && line[pos] == '[') {
      const std::size_t close = line.find(']', pos + 1);
      if (close != std::string::npos) {
        bracket = line.substr(pos + 1, close - pos - 1);
        if (close + 1 < line.size()) {
          const std::size_t after = skip_ws(line, close + 1);
          if (after < line.size()) text_raw = line.substr(after);
          else continue;
        } else {
          bracket.clear();
          text_raw = line.substr(pos);
        }
      } else {
        text_raw = line.substr(pos);
      }
    } else if (pos < line.size()) {
      text_raw = line.substr(pos);
    } else {
      continue;
    }
    const std::string bracket_trim = trim_ws(bracket);
    const std::string text_trim = trim_ws(text_raw);
    if (text_trim.empty()) continue;
    std::optional<std::string> parsed_at;
    if (!bracket_trim.empty() && bracket_trim != "unknown") parsed_at = parse_date_iso(bracket_trim);
    std::string text = text_trim;
    if (!parsed_at.has_value() && !bracket_trim.empty() && bracket_trim != "unknown") {
      text = "[" + bracket_trim + "] " + text;
    }
    Json::Object entry;
    entry.emplace_back("scope", Json::string(scope));
    entry.emplace_back("text", Json::string(text));
    if (parsed_at.has_value()) entry.emplace_back("at", Json::string(*parsed_at));
    entries.push_back(Json::object(std::move(entry)));
    if (entries.size() >= MAX_STORED_ENTRIES) break;
  }
  return entries;
}
[[nodiscard]] std::optional<Json> coerce_transfer_entry(const Json& value) {
  if (!value.is_object()) return std::nullopt;
  const Json* text = value.find("text");
  if (text == nullptr || !text->is_string() || trim_ws(text->as_string()).empty()) return std::nullopt;
  const Json* scope = value.find("scope");
  const std::string scope_name = scope != nullptr && scope->is_string() && scope->as_string() == "user" ? "user" : "project";
  const Json* at = value.find("at");
  std::optional<std::string> parsed_at;
  if (at != nullptr && at->is_string()) {
    const auto parsed = parse_date_iso(trim_ws(at->as_string()));
    if (parsed.has_value()) parsed_at = parsed;
  }
  Json::Object entry;
  entry.emplace_back("scope", Json::string(scope_name));
  entry.emplace_back("text", Json::string(text->as_string()));
  if (parsed_at.has_value()) entry.emplace_back("at", Json::string(*parsed_at));
  return Json::object(std::move(entry));
}
[[nodiscard]] std::optional<Json> parse_json_memory(std::string_view content) {
  if (content.starts_with('[')) {
    Json parsed;
    try { parsed = cppan::parse(content); } catch (...) { return std::nullopt; }
    if (!parsed.is_array()) return std::nullopt;
    Json::Array out;
    const Json::Array& items = parsed.as_array();
    const std::size_t limit = std::min<std::size_t>(items.size(), MAX_STORED_ENTRIES);
    for (std::size_t i = 0; i < limit; ++i) {
      const auto entry = coerce_transfer_entry(items[i]);
      if (!entry.has_value()) return std::nullopt;
      out.push_back(*entry);
    }
    return Json::array(std::move(out));
  }
  Json::Array out;
  for (const std::string& line : split_lines(content)) {
    if (trim_ws(line).empty()) continue;
    Json parsed;
    try { parsed = cppan::parse(line); } catch (...) { return std::nullopt; }
    const auto entry = coerce_transfer_entry(parsed);
    if (!entry.has_value()) return std::nullopt;
    out.push_back(*entry);
    if (out.size() >= MAX_STORED_ENTRIES) break;
  }
  return Json::array(std::move(out));
}
[[nodiscard]] Json json_array(const std::vector<Json>& values) {
  Json::Array out = values;
  return Json::array(std::move(out));
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> listMemory(const cppan::Json& set, const cppan::Json& options) {
  const auto rows = list_memory_impl(set, options);
  if (!rows.has_value()) return cppan::unexpected(rows.error());
  Json::Array out;
  for (const RowData& row : *rows) {
    Json::Object item;
    item.emplace_back("entry", *row.entry);
    item.emplace_back("index", Json::real(static_cast<double>(row.index)));
    out.push_back(Json::object(std::move(item)));
  }
  return Json::array(std::move(out));
}
[[nodiscard]] cppan::Result<cppan::Json> memoryBudget(const cppan::Json& set) {
  if (set.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'all')"));
  const Json* all = get(set, "all");
  if (all == nullptr || !all->is_array()) return cppan::unexpected(type_error("set.all is not iterable"));
  double bytes = 0.0;
  for (const Json& entry : all->as_array()) bytes += static_cast<double>(js_value_string(get(entry, "text")).size() + 3);
  const std::size_t entries = all->as_array().size();
  Json::Object out;
  out.emplace_back("entries", Json::real(static_cast<double>(entries)));
  out.emplace_back("bytes", Json::real(bytes));
  out.emplace_back("over", Json::boolean(entries > MAX_PROMPT_ENTRIES || bytes > static_cast<double>(MAX_PROMPT_BYTES)));
  return Json::object(std::move(out));
}
[[nodiscard]] cppan::Result<std::string> formatMemoryList(const cppan::Json& set, const cppan::Json& options) {
  return format_memory_list_impl(set, options);
}
[[nodiscard]] cppan::Result<std::string> formatMemoryExport(const cppan::Json& set, const cppan::Json& scope) {
  return format_memory_export_impl(set, scope);
}
[[nodiscard]] cppan::Result<cppan::Json> parseMemoryExport(std::string_view content) {
  return json_array(parse_memory_export_impl(content));
}
[[nodiscard]] cppan::Result<cppan::Json> parseMemoryTransfer(std::string_view content) {
  const std::string trimmed = trim_ws(content);
  if (trimmed.empty()) return Json::array();
  if (trimmed.starts_with('{') || trimmed.starts_with('[')) {
    const auto json = parse_json_memory(trimmed);
    if (json.has_value()) return *json;
  }
  return json_array(parse_memory_export_impl(content));
}

namespace {
using cppan::Json;
constexpr std::size_t MAX_MEMORY_LENGTH = 1000;
[[nodiscard]] std::size_t utf16_units(std::string_view text) {
  std::size_t units = 0, index = 0;
  while (index < text.size()) {
    const unsigned char first = static_cast<unsigned char>(text[index]);
    const std::size_t len = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 1;
    units += len == 4 ? 2 : 1;
    index += len;
  }
  return units;
}
void memory_write_atomic(const std::string& file, const std::string& content) {
  const std::filesystem::path target(file);
  std::error_code ec;
  if (!target.parent_path().empty()) std::filesystem::create_directories(target.parent_path(), ec);
  const std::string temp = file + ".tmp-" + std::to_string(::getpid()) + "-" + std::to_string(std::chrono::steady_clock::now().time_since_epoch().count());
  {
    std::ofstream out(temp, std::ios::binary | std::ios::trunc);
    if (!out) throw cppan::PortError{"Error", "cannot write " + file};
    out.write(content.data(), static_cast<std::streamsize>(content.size()));
    if (!out) throw cppan::PortError{"Error", "cannot write " + file};
  }
  std::filesystem::rename(temp, target, ec);
  if (ec) {
    std::filesystem::remove(temp, ec);
    throw cppan::PortError{"Error", "cannot rename memory file into place"};
  }
}
void remove_memory_file(const std::string& file) {
  std::error_code ec;
  std::filesystem::remove(file, ec);
}
void write_memory_file(const std::string& file, const Json::Array& entries) {
  if (entries.empty()) { remove_memory_file(file); return; }
  std::string content;
  for (std::size_t i = 0; i < entries.size(); ++i) {
    if (i != 0) content.push_back('\n');
    const Json& entry = entries[i];
    Json::Object record;
    const Json* at = entry.is_object() ? entry.find("at") : nullptr;
    const Json* text = entry.is_object() ? entry.find("text") : nullptr;
    record.emplace_back("at", at != nullptr ? *at : Json::string(""));
    record.emplace_back("text", text != nullptr ? *text : Json::string(""));
    content += cppan::dump(Json::object(std::move(record)), false);
  }
  content.push_back('\n');
  memory_write_atomic(file, content);
}
[[nodiscard]] std::string memory_file_of(const std::string& scope, const Json& config, const std::string& cwd,
                                        const Json& dshHome, std::string_view home) {
  const auto file = mdsh::memoryFilePath(Json::string(scope), config, cwd, dshHome, home);
  if (!file.has_value()) throw cppan::PortError{file.error().type, file.error().message};
  return *file;
}
[[nodiscard]] std::string memory_dsh_value(const Json& dshHome) {
  if (dshHome.is_string()) return dshHome.as_string();
  if (dshHome.is_null()) return "";
  const char* env = std::getenv("DSH_HOME");
  return env != nullptr ? env : "";
}
[[nodiscard]] Json::Array read_entries(const std::string& file, const std::string& scope) {
  const auto entries = mdsh::readMemoryFile(file, Json::string(scope));
  if (!entries.has_value()) throw cppan::PortError{entries.error().type, entries.error().message};
  return entries->as_array();
}
[[nodiscard]] Json memory_string_fields(const std::string& scope, const std::string& text,
                                        const std::string& at, const std::string& file) {
  Json::Object out;
  out.emplace_back("scope", Json::string(scope));
  out.emplace_back("text", Json::string(text));
  out.emplace_back("at", Json::string(at));
  out.emplace_back("file", Json::string(file));
  return Json::object(std::move(out));
}
[[nodiscard]] std::string scope_name(const Json& scope) {
  return scope.is_string() ? scope.as_string() : "";
}
[[nodiscard]] std::string js_trim(const std::string& value) {
  std::size_t start = 0, end = value.size();
  while (start < end && (static_cast<unsigned char>(value[start]) <= 0x20)) ++start;
  while (end > start && (static_cast<unsigned char>(value[end - 1]) <= 0x20)) --end;
  return value.substr(start, end - start);
}
[[nodiscard]] std::string transfer_path_impl(std::string_view cwd, const Json& path_json, const Json& dshHome) {
  std::string name;
  if (path_json.is_string()) name = js_trim(path_json.as_string());
  else if (path_json.is_object() && path_json.find("$opaque") != nullptr) name = "";
  else if (path_json.is_null()) name = "";
  const std::string dsh = memory_dsh_value(dshHome);
  if (!name.empty() && dsh.empty()) {
    const auto checked = mdsh::checked_impl(cwd, name, std::string(cwd));
    if (!checked.has_value()) throw cppan::PortError{checked.error().type, checked.error().message};
    return *checked;
  }
  const auto workspace = mdsh::workspace_data_path_for(cwd, name.empty() ? "memory-export.md" : name, dsh);
  if (!workspace.has_value()) throw cppan::PortError{workspace.error().type, workspace.error().message};
  return *workspace;
}
[[nodiscard]] Json import_entries_impl(const std::string& scope, const Json::Array& entries, const Json& config,
                                       const std::string& cwd, const Json& now, const Json& dshHome,
                                       std::string_view home, double& added, double& skipped) {
  const std::string file = memory_file_of(scope, config, cwd, dshHome, home);
  Json::Array existing = read_entries(file, scope);
  std::unordered_set<std::string> seen;
  for (const Json& entry : existing) {
    const Json* text = entry.is_object() ? entry.find("text") : nullptr;
    if (text != nullptr && text->is_string()) seen.insert(text->as_string());
  }
  for (const Json& entry : entries) {
    std::string raw;
    if (entry.is_object()) {
      const Json* text = entry.find("text");
      if (text != nullptr && text->is_string()) raw = text->as_string();
      else throw cppan::PortError{"TypeError", "Cannot read properties of undefined (reading 'replace')"};
    } else throw cppan::PortError{"TypeError", "Cannot read properties of null (reading 'text')"};
    const auto normalized = mdsh::normalizeMemoryText(raw);
    if (!normalized.has_value()) throw cppan::PortError{normalized.error().type, normalized.error().message};
    const std::string text = *normalized;
    if (text.empty() || utf16_units(text) > MAX_MEMORY_LENGTH || seen.count(text) != 0) { skipped += 1; continue; }
    std::string at;
    const Json* at_field = entry.find("at");
    if (at_field != nullptr && at_field->is_string()) at = at_field->as_string();
    else if (at_field != nullptr && at_field->is_null()) at = "";
    if (!(at_field != nullptr && !at_field->is_null())) {
      // fall back to `now.toISOString()`
      if (!now.is_object() || now.find("toISOString") == nullptr) {
        // a Date cannot cross the JSON wire; only opaque undefined reaches here for omitted at
        // and calling .toISOString on it throws in the original
        throw cppan::PortError{"TypeError", "now.toISOString is not a function"};
      }
      at = "";
    }
    if (at_field != nullptr && at_field->is_string()) {
      // keep provided timestamp
    }
    Json entry_json = memory_string_fields(scope, text, at, file);
    existing.push_back(entry_json);
    seen.insert(text);
    added += 1;
  }
  if (added > 0) {
    Json::Array kept;
    if (existing.size() > MAX_STORED_ENTRIES) {
      const std::size_t start = existing.size() - MAX_STORED_ENTRIES;
      for (std::size_t i = start; i < existing.size(); ++i) kept.push_back(existing[i]);
    } else kept = existing;
    write_memory_file(file, kept);
  }
  return Json::object();
}
}  // namespace

[[nodiscard]] cppan::Result<cppan::Json> removeMemory(const cppan::Json& scope_json, double index, const cppan::Json& config, std::string_view cwd, const cppan::Json& dshHome, std::string_view home) {
  try {
    if (!std::isfinite(index) || std::trunc(index) != index || index < 1) return cppan::unexpected(type_error("memory index must be a positive integer"));
    const std::string scope = scope_name(scope_json);
    const std::string file = memory_file_of(scope, config, std::string(cwd), dshHome, home);
    Json::Array entries = read_entries(file, scope);
    const double position = static_cast<double>(entries.size()) - index;
    Json::Object out;
    if (position < 0 || position >= static_cast<double>(entries.size())) {
      out.emplace_back("removed", Json::boolean(false));
      out.emplace_back("index", Json::real(index));
      return Json::object(std::move(out));
    }
    const Json removed = entries[static_cast<std::size_t>(position)];
    entries.erase(entries.begin() + static_cast<std::ptrdiff_t>(position));
    write_memory_file(file, entries);
    out.emplace_back("removed", Json::boolean(true));
    out.emplace_back("entry", removed);
    out.emplace_back("index", Json::real(index));
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<cppan::Json> editMemory(const cppan::Json& scope_json, double index, std::string_view raw_text, const cppan::Json& config, std::string_view cwd, const cppan::Json& dshHome, std::string_view home) {
  try {
    if (!std::isfinite(index) || std::trunc(index) != index || index < 1) return cppan::unexpected(type_error("memory index must be a positive integer"));
    const auto normalized = mdsh::normalizeMemoryText(raw_text);
    if (!normalized.has_value()) return cppan::unexpected(cppan::PortError{normalized.error().type, normalized.error().message});
    const std::string text = *normalized;
    if (text.empty()) return cppan::unexpected(type_error("memory text is empty"));
    if (utf16_units(text) > MAX_MEMORY_LENGTH) return cppan::unexpected(type_error("memory text is longer than 1000 characters"));
    const std::string scope = scope_name(scope_json);
    const std::string file = memory_file_of(scope, config, std::string(cwd), dshHome, home);
    Json::Array entries = read_entries(file, scope);
    const double position = static_cast<double>(entries.size()) - index;
    Json::Object out;
    if (position < 0 || position >= static_cast<double>(entries.size())) {
      out.emplace_back("updated", Json::boolean(false));
      out.emplace_back("index", Json::real(index));
      return Json::object(std::move(out));
    }
    const std::size_t pos = static_cast<std::size_t>(position);
    const Json previous = entries[pos];
    const Json* prev_text = previous.is_object() ? previous.find("text") : nullptr;
    if (prev_text != nullptr && prev_text->is_string() && prev_text->as_string() == text) {
      out.emplace_back("updated", Json::boolean(false));
      out.emplace_back("previous", previous);
      out.emplace_back("index", Json::real(index));
      return Json::object(std::move(out));
    }
    for (std::size_t i = 0; i < entries.size(); ++i) {
      if (i == pos) continue;
      const Json* item_text = entries[i].is_object() ? entries[i].find("text") : nullptr;
      if (item_text != nullptr && item_text->is_string() && item_text->as_string() == text) {
        return cppan::unexpected(type_error("memory already exists: " + text));
      }
    }
    const Json* prev_at = previous.is_object() ? previous.find("at") : nullptr;
    const std::string at = prev_at != nullptr && prev_at->is_string() ? prev_at->as_string() : "";
    Json entry = memory_string_fields(scope, text, at, file);
    entries[pos] = entry;
    write_memory_file(file, entries);
    out.emplace_back("updated", Json::boolean(true));
    out.emplace_back("previous", previous);
    out.emplace_back("entry", entry);
    out.emplace_back("index", Json::real(index));
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<double> clearMemory(const cppan::Json& scope_json, const cppan::Json& config, std::string_view cwd, const cppan::Json& dshHome, std::string_view home) {
  try {
    const std::string scope = scope_name(scope_json);
    const std::string file = memory_file_of(scope, config, std::string(cwd), dshHome, home);
    Json::Array entries = read_entries(file, scope);
    if (entries.empty()) return 0.0;
    remove_memory_file(file);
    return static_cast<double>(entries.size());
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<bool> memoryFileUnreadable(std::string_view file) {
  std::error_code ec;
  const auto status = std::filesystem::status(file, ec);
  if (ec || status.type() == std::filesystem::file_type::not_found) return false;
  if (std::filesystem::is_directory(status)) return true;
  std::ifstream input(std::string(file), std::ios::binary);
  if (input) {
    char buffer[1];
    input.read(buffer, 1);
    if (!input.bad()) return false;
  }
  return true;
}

[[nodiscard]] cppan::Result<cppan::Json> importMemory(const cppan::Json& scope_json, const cppan::Json& entries, const cppan::Json& config, std::string_view cwd, const cppan::Json& now, const cppan::Json& dshHome, std::string_view home) {
  try {
    if (!entries.is_array()) return cppan::unexpected(type_error("entries is not iterable"));
    double added = 0, skipped = 0;
    import_entries_impl(scope_name(scope_json), entries.as_array(), config, std::string(cwd), now, dshHome, home, added, skipped);
    Json::Object out;
    out.emplace_back("added", Json::real(added));
    out.emplace_back("skipped", Json::real(skipped));
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<std::string> memoryTransferPath(std::string_view cwd, const cppan::Json& path, const cppan::Json& dshHome) {
  try {
    return transfer_path_impl(cwd, path, dshHome);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<cppan::Json> exportMemoryToFile(const cppan::Json& config, std::string_view cwd, const cppan::Json& scope, const cppan::Json& path, const cppan::Json& dshHome, std::string_view home) {
  try {
    const auto set = mdsh::loadMemory(config, cwd, dshHome, home);
    if (!set.has_value()) return cppan::unexpected(cppan::PortError{set.error().type, set.error().message});
    const Json* project = set->find("project");
    const Json* user = set->find("user");
    std::size_t count = 0;
    if (scope.is_string() && scope.as_string() == "project") count = project != nullptr && project->is_array() ? project->as_array().size() : 0;
    else if (scope.is_string() && scope.as_string() == "user") count = user != nullptr && user->is_array() ? user->as_array().size() : 0;
    else if (scope.is_null() || (scope.is_object() && scope.find("$opaque") != nullptr)) count = user != nullptr && user->is_array() ? user->as_array().size() : 0;
    else count = user != nullptr && user->is_array() ? user->as_array().size() : 0;
    const auto content = formatMemoryExport(*set, scope);
    if (!content.has_value()) return cppan::unexpected(content.error());
    if (content->size() > 256000) return cppan::unexpected(type_error("memory export exceeds 256000 bytes"));
    const std::string file = transfer_path_impl(cwd, path, dshHome);
    memory_write_atomic(file, *content);
    Json::Object out;
    out.emplace_back("path", Json::string(file));
    out.emplace_back("entries", Json::real(static_cast<double>(count)));
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

[[nodiscard]] cppan::Result<cppan::Json> importMemoryFromFile(const cppan::Json& config, std::string_view cwd, const cppan::Json& path, const cppan::Json& scope, const cppan::Json& dshHome, std::string_view home) {
  try {
    const std::string file = transfer_path_impl(cwd, path, dshHome);
    std::ifstream input(file, std::ios::binary);
    if (!input) return cppan::unexpected(type_error("could not read " + file + ": ENOENT: no such file or directory"));
    std::string content((std::istreambuf_iterator<char>(input)), std::istreambuf_iterator<char>());
    if (content.size() > 256000) return cppan::unexpected(type_error("memory import exceeds 256000 bytes"));
    const auto parsed = parseMemoryTransfer(content);
    if (!parsed.has_value()) return cppan::unexpected(parsed.error());
    Json::Array project_group, user_group;
    for (const Json& entry : parsed->as_array()) {
      const std::string target = scope.is_string() ? scope.as_string()
          : (entry.is_object() && entry.find("scope") != nullptr && entry.find("scope")->is_string() ? entry.find("scope")->as_string() : "project");
      if (target == "user") user_group.push_back(entry);
      else project_group.push_back(entry);
    }
    double added = 0, skipped = 0;
    Json::Object dummy_now;
    if (!project_group.empty()) import_entries_impl("project", project_group, config, std::string(cwd), Json::object(), dshHome, home, added, skipped);
    if (!user_group.empty()) import_entries_impl("user", user_group, config, std::string(cwd), Json::object(), dshHome, home, added, skipped);
    Json::Object out;
    out.emplace_back("added", Json::real(added));
    out.emplace_back("skipped", Json::real(skipped));
    out.emplace_back("path", Json::string(file));
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}

}  // namespace memory
