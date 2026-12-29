// Port of src.terminal.chat.workspace.file-preview (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <optional>
#include <regex>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module file_preview;
namespace file_preview {
namespace {
using cppan::Json;
constexpr auto ICASE = std::regex_constants::icase;
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] cppan::PortError type_error(std::string message) { return cppan::PortError{"TypeError", std::move(message)}; }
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
[[nodiscard]] std::string trim_js(std::string_view text) {
  std::size_t begin = 0;
  while (begin < text.size()) {
    std::size_t next = begin;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value() || !is_ws(*cp)) break;
    begin = next;
  }
  std::size_t end = text.size();
  while (end > begin) {
    std::size_t start = end - 1;
    while (start > begin && (static_cast<unsigned char>(text[start]) & 0xC0) == 0x80) --start;
    std::size_t next = start;
    const auto cp = decode_utf8(text, next);
    if (cp.has_value() && next == end && is_ws(*cp)) end = start;
    else break;
  }
  return std::string(text.substr(begin, end - begin));
}
[[nodiscard]] bool has_control(std::string_view text) {
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) return true;
    if (*cp <= 0x1F || (*cp >= 0x7F && *cp <= 0x9F)) return true;
    index = next;
  }
  return false;
}
[[nodiscard]] std::string strip_quotes(std::string_view text) {
  if (text.size() >= 3) {
    const char first = text.front();
    if ((first == '"' || first == '\'' || first == '`') && text.back() == first) {
      return std::string(text.substr(1, text.size() - 2));
    }
  }
  return std::string(text);
}
[[nodiscard]] bool truthy(const Json& value) {
  if (value.is_null()) return false;
  if (value.is_bool()) return value.as_bool();
  if (value.is_number()) return value.as_number() != 0.0;
  if (value.is_string()) return !value.as_string().empty();
  return true;
}
[[nodiscard]] std::optional<std::string> percent_decode(std::string_view text) {
  std::string out;
  auto hex = [](char ch) -> int {
    if (ch >= '0' && ch <= '9') return ch - '0';
    if (ch >= 'a' && ch <= 'f') return ch - 'a' + 10;
    if (ch >= 'A' && ch <= 'F') return ch - 'A' + 10;
    return -1;
  };
  for (std::size_t i = 0; i < text.size(); ++i) {
    if (text[i] != '%') { out.push_back(text[i]); continue; }
    if (i + 2 >= text.size()) return std::nullopt;
    const int hi = hex(text[i + 1]), lo = hex(text[i + 2]);
    if (hi < 0 || lo < 0) return std::nullopt;
    out.push_back(static_cast<char>((hi << 4) | lo));
    i += 2;
  }
  return out;
}
[[nodiscard]] std::optional<double> parse_line_number(const std::string& digits) {
  if (digits.empty()) return std::nullopt;
  for (const char ch : digits) if (ch < '0' || ch > '9') return std::nullopt;
  char* end = nullptr;
  const double value = std::strtod(digits.c_str(), &end);
  if (end == digits.c_str() || *end != '\0') return std::nullopt;
  if (!std::isfinite(value) || std::trunc(value) != value || value <= 0 || value > 9007199254740991.0) return std::nullopt;
  return value;
}
[[nodiscard]] Json location_result(const std::string& path, std::optional<double> line) {
  if (line) {
    Json::Object object;
    object.emplace_back("path", Json::string(path));
    object.emplace_back("line", Json::real(*line));
    return Json::object(std::move(object));
  }
  return Json::object({{"path", Json::string(path)}});
}
[[nodiscard]] std::optional<Json> parse_location(std::string_view raw, bool link) {
  if (raw.size() > 4096 || has_control(raw)) return std::nullopt;
  std::string path = trim_js(raw);
  if (path.starts_with('@')) path.erase(0, 1);
  path = strip_quotes(path);
  static const std::regex suffix_re(R"RE((?::(\d+)(?::\d+)?|#L(\d+)(?:C\d+)?(?:-L?\d+)?)$)RE", ICASE);
  std::smatch suffix;
  std::optional<double> line;
  if (std::regex_search(path, suffix, suffix_re)) {
    const std::string line_digits = suffix[1].matched ? suffix[1].str() : suffix[2].str();
    path = strip_quotes(std::string_view(path).substr(0, static_cast<std::size_t>(suffix.position())));
    line = parse_line_number(line_digits);
  }
  std::string lower_path = path;
  for (char& ch : lower_path) if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch + 32);
  if (lower_path.starts_with("file://")) {
    std::string_view rest(path);
    rest.remove_prefix(7);
    const std::size_t slash = rest.find_first_of("/?#");
    const std::string_view host = slash == std::string_view::npos ? rest : rest.substr(0, slash);
    std::string host_lower(host);
    for (char& ch : host_lower) if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch + 32);
    if (!host_lower.empty() && host_lower != "localhost") return std::nullopt;
    std::string_view after = slash == std::string_view::npos ? std::string_view{} : rest.substr(slash);
    const std::size_t query = after.find('?');
    if (query != std::string_view::npos && query + 1 < after.size()) return std::nullopt;
    if (query != std::string_view::npos) after = after.substr(0, query);
    const std::size_t hash = after.find('#');
    if (hash != std::string_view::npos) after = after.substr(0, hash);
    if (!after.starts_with('/')) return std::nullopt;
    const auto decoded = percent_decode(after);
    if (!decoded) return std::nullopt;
    path = *decoded;
  } else if (link) {
    const std::size_t hash = path.find('#');
    const std::string_view before = hash == std::string::npos ? std::string_view(path) : std::string_view(path).substr(0, hash);
    const auto decoded = percent_decode(before);
    if (!decoded) return std::nullopt;
    path = *decoded;
  }
  if (path.empty() || has_control(path) || path.starts_with("//") || path.starts_with("\\\\")) return std::nullopt;
  bool has_scheme = false;
  if (!path.empty() && ((path[0] >= 'a' && path[0] <= 'z') || (path[0] >= 'A' && path[0] <= 'Z'))) {
    for (std::size_t i = 1; i < path.size(); ++i) {
      const char ch = path[i];
      if (ch == ':') { has_scheme = true; break; }
      if (!((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') ||
            ch == '_' || ch == '+' || ch == '.' || ch == '-')) break;
    }
  }
  if (has_scheme) {
    const bool drive = path.size() >= 3 && path[1] == ':' && (path[2] == '\\' || path[2] == '/');
    if (!drive) return std::nullopt;
  }
  return location_result(path, line);
}
[[nodiscard]] std::string display_inline(std::string_view text) {
  std::string out;
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp.has_value()) { out.push_back(text[index]); ++index; continue; }
    if (*cp <= 0x1F || (*cp >= 0x7F && *cp <= 0x9F)) {
      char buffer[8];
      std::snprintf(buffer, sizeof buffer, "\\x%02x", static_cast<unsigned int>(*cp));
      out += buffer;
    } else {
      out.append(text.substr(index, next - index));
    }
    index = next;
  }
  return out;
}
[[nodiscard]] std::string strip_ansi(std::string_view text) {
  std::string out;
  std::size_t index = 0;
  while (index < text.size()) {
    if (text[index] == 0x1B && index + 1 < text.size()) {
      const char kind = text[index + 1];
      if (kind == '[') {
        index += 2;
        while (index < text.size()) {
          const unsigned char final = static_cast<unsigned char>(text[index++]);
          if (final >= 0x40 && final <= 0x7E) break;
        }
        continue;
      }
      if (kind == ']') {
        index += 2;
        while (index < text.size()) {
          if (text[index] == '\a') { ++index; break; }
          if (text[index] == 0x1B && index + 1 < text.size() && text[index + 1] == '\\') { index += 2; break; }
          ++index;
        }
        continue;
      }
      if (kind >= '@' && kind <= '_') { index += 2; continue; }
    }
    out.push_back(text[index++]);
  }
  return out;
}
[[nodiscard]] int visible_width(std::string_view text) {
  int width = 0;
  std::size_t index = 0;
  while (index < text.size()) {
    std::size_t next = index;
    const auto cp = decode_utf8(text, next);
    if (!cp) { ++index; ++width; continue; }
    if (*cp <= 0x1F || (*cp >= 0x7F && *cp <= 0x9F) || (*cp >= 0x300 && *cp <= 0x36F)) {
    } else if ((*cp >= 0x1100 && *cp <= 0x115F) || (cp >= 0x2E80 && *cp <= 0xA4CF) ||
               (*cp >= 0xAC00 && *cp <= 0xD7A3) || (*cp >= 0xF900 && *cp <= 0xFAFF) ||
               (*cp >= 0x1F300 && *cp <= 0x1FAFF) || (*cp >= 0xFF00 && *cp <= 0xFF60)) width += 2;
    else width += 1;
    index = next;
  }
  return width;
}
[[nodiscard]] std::string prefix_bytes(std::string_view text, std::size_t limit) {
  if (text.empty() || limit == 0) return "";
  if (text.size() <= limit) return std::string(text);
  std::size_t end = limit;
  while (end > 0 && (static_cast<unsigned char>(text[end]) & 0xC0) == 0x80) --end;
  return std::string(text.substr(0, end));
}
[[nodiscard]] bool file_name_test(std::string_view path) {
  if (path.find('/') != std::string_view::npos || path.find('\\') != std::string_view::npos) return true;
  const std::size_t dot = path.rfind('.');
  if (dot != std::string_view::npos && dot + 1 < path.size()) {
    bool ok = true;
    for (std::size_t i = dot + 1; i < path.size(); ++i) {
      const unsigned char ch = static_cast<unsigned char>(path[i]);
      if (!((ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch == '_' || ch == '-' || ch >= 0x80)) {
        ok = false;
        break;
      }
    }
    if (ok) return true;
  }
  if (path.size() >= 2 && path[0] >= 'A' && path[0] <= 'Z') {
    bool upper_word = true;
    for (std::size_t i = 1; i < path.size(); ++i) {
      const char ch = path[i];
      if (!((ch >= 'A' && ch <= 'Z') || ch == '_' || ch == '-')) { upper_word = false; break; }
    }
    if (upper_word) return true;
    if (path.ends_with("file")) {
      bool middle = true;
      for (std::size_t i = 1; i + 4 < path.size(); ++i) {
        const char ch = path[i];
        if (!((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '_')) {
          middle = false;
          break;
        }
      }
      if (middle) return true;
    }
  }
  return false;
}
[[nodiscard]] std::optional<Json> path_at_column_impl(std::string_view rendered, double column, const Json& palette) {
  std::string row(rendered);
  const std::string marker = "\x1B_pi:c\a";
  for (std::size_t at = row.find(marker); at != std::string::npos; at = row.find(marker)) row.erase(at, marker.size());
  const std::string text = strip_ansi(row);
  const int width = visible_width(text);
  if (column < 0 || column >= static_cast<double>(width)) return std::nullopt;
  const std::size_t index = std::min<std::size_t>(text.size(), static_cast<std::size_t>(std::floor(column)));
  // OSC 8 hyperlinks override the visible label.
  std::string target;
  std::size_t scan = 0;
  while (scan < row.size()) {
    const std::size_t start = row.find("\x1B]8;", scan);
    if (start == std::string::npos) break;
    const std::size_t semi1 = row.find(';', start + 4);
    if (semi1 == std::string::npos) break;
    const std::size_t target_end = row.find_first_of(std::string("\a\x1B", 2), semi1 + 1);
    if (target_end == std::string::npos) break;
    const std::string_view target_value(row.data() + semi1 + 1, target_end - (semi1 + 1));
    if (strip_ansi(std::string_view(row).substr(0, start)).size() > index) break;
    target = std::string(target_value);
    if (row[target_end] == '\a') scan = target_end + 1;
    else if (target_end + 1 < row.size() && row[target_end + 1] == '\\') scan = target_end + 2;
    else scan = target_end;
  }
  if (!target.empty()) return parse_location(target, true);
  if (truthy(palette)) {
    // JSON cannot provide palette callbacks; only used when no styled span is inspected.
  }
  static const std::regex tokens(
      R"RE(\[[^\]]*\]\(([^)]+)\)|@?(["'`])[^"'`]+\2(?::\d+(?::\d+)?)?|(?:\([^\s()]+\)(?=\/)|\[[^\s\]]+\]|[^\s"'‘’“”`()[\]{}<>│▏，。；：！？、（）【】,;])+)RE");
  const std::string source(text);
  for (std::sregex_iterator it(source.cbegin(), source.cend(), tokens), end; it != end; ++it) {
    const std::smatch& match = *it;
    const std::size_t token_start = static_cast<std::size_t>(match[0].first - source.cbegin());
    const std::size_t token_end = token_start + static_cast<std::size_t>(match.length());
    if (index < token_start || index >= token_end) continue;
    if (match[1].matched && match[1].length() > 0) return parse_location(match[1].str(), true);
    std::string value = match[0].str();
    while (!value.empty() && (value.back() == '.' || value.back() == '!' || value.back() == '?' || value.back() == ':')) value.pop_back();
    if (index >= token_start + value.size()) return std::nullopt;
    const auto location = parse_location(value, false);
    if (location && (match[2].matched || value.starts_with('@') ||
                     file_name_test((*location).find("path")->as_string()))) {
      return location;
    }
  }
  return std::nullopt;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> parseFileLocation(std::string_view raw, const cppan::Json& link) {
  const auto parsed = parse_location(raw, truthy(link));
  if (!parsed) return opaque_undefined();
  return *parsed;
}
[[nodiscard]] cppan::Result<cppan::Json> pathAtPosition(const cppan::Json& rowAt, double row, double column,
                                                       double width, const cppan::Json& palette) {
  (void)row; (void)column; (void)width; (void)palette;
  if (rowAt.is_null()) return cppan::unexpected(type_error("rowAt is not a function"));
  return cppan::unexpected(type_error("rowAt is not a function"));
}
[[nodiscard]] cppan::Result<cppan::Json> pathAtColumn(std::string_view rendered, double column,
                                                     const cppan::Json& palette) {
  const auto parsed = path_at_column_impl(rendered, column, palette);
  if (!parsed) return opaque_undefined();
  return *parsed;
}
[[nodiscard]] cppan::Result<cppan::Json> previewText(std::string_view text, const cppan::Json& truncated) {
  const std::string bounded = prefix_bytes(text, 256 * 1024);
  std::vector<std::string> raw_lines;
  if (!bounded.empty()) {
    std::string_view content(bounded);
    if (content.ends_with("\r\n")) content.remove_suffix(2);
    else if (content.ends_with('\n')) content.remove_suffix(1);
    std::size_t start = 0;
    for (;;) {
      const std::size_t newline = content.find('\n', start);
      std::string_view line = newline == std::string_view::npos ? content.substr(start)
                                                                 : content.substr(start, newline - start);
      if (line.ends_with('\r')) line.remove_suffix(1);
      raw_lines.emplace_back(line);
      if (newline == std::string_view::npos) break;
      start = newline + 1;
    }
  }
  const std::size_t total_lines = raw_lines.size();
  Json::Array lines;
  for (std::size_t i = 0; i < raw_lines.size() && i < 5000; ++i) {
    std::string line = raw_lines[i];
    std::string expanded;
    expanded.reserve(line.size());
    for (const char ch : line) {
      if (ch == '\t') expanded += "    ";
      else expanded.push_back(ch);
    }
    lines.push_back(Json::string(display_inline(expanded)));
  }
  Json truncated_value;
  if (truthy(truncated)) truncated_value = truncated;
  else truncated_value = Json::boolean(bounded.size() < text.size() || total_lines > 5000);
  if (truncated_value.is_integer()) truncated_value = Json::real(static_cast<double>(truncated_value.as_int()));
  return Json::object({{"lines", Json::array(std::move(lines))}, {"truncated", std::move(truncated_value)}});
}
[[nodiscard]] bool is_undefined_marker(const cppan::Json& value) {
  if (!value.is_object() || value.as_object().size() != 1) return false;
  const cppan::Json* marker = value.find("$opaque");
  return marker != nullptr && marker->is_string() && marker->as_string() == "undefined";
}
[[nodiscard]] const cppan::Json* parseFileLocationFast(std::string_view raw, const cppan::Json& link) {
  if (raw.empty()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = parseFileLocation(raw, link);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
[[nodiscard]] const cppan::Json* pathAtPositionFast(const cppan::Json& rowAt, double row, double column,
                                                   double width, const cppan::Json& palette) {
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = pathAtPosition(rowAt, row, column, width, palette);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
[[nodiscard]] const cppan::Json* pathAtColumnFast(std::string_view rendered, double column,
                                                  const cppan::Json& palette) {
  if (rendered.empty()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = pathAtColumn(rendered, column, palette);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return is_undefined_marker(storage) ? nullptr : &storage;
}
[[nodiscard]] const cppan::Json* previewTextFast(std::string_view text, const cppan::Json& truncated) {
  if (text.empty() && (truncated.is_null() || (truncated.is_bool() && !truncated.as_bool()))) {
    static const cppan::Json value = cppan::Json::object(
        {{"lines", cppan::Json::array()}, {"truncated", cppan::Json::boolean(false)}});
    return &value;
  }
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = previewText(text, truncated);
  if (!built.has_value()) throw built.error();
  storage = *built;
  return &storage;
}
}  // namespace file_preview
