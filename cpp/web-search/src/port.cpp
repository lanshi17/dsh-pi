// Port of src.tools.web-search (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <ctime>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module web_search;
namespace web_search {
namespace {
using cppan::Json;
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
[[nodiscard]] std::string encode_utf8(char32_t cp) {
  std::string out;
  if (cp < 0x80) out.push_back(static_cast<char>(cp));
  else if (cp < 0x800) {
    out.push_back(static_cast<char>(0xC0 | (cp >> 6)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else if (cp < 0x10000) {
    out.push_back(static_cast<char>(0xE0 | (cp >> 12)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  } else {
    out.push_back(static_cast<char>(0xF0 | (cp >> 18)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 12) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | ((cp >> 6) & 0x3F)));
    out.push_back(static_cast<char>(0x80 | (cp & 0x3F)));
  }
  return out;
}
[[nodiscard]] char ascii_lower(char ch) {
  return ch >= 'A' && ch <= 'Z' ? static_cast<char>(ch + 32) : ch;
}
[[nodiscard]] bool starts_ci(std::string_view text, std::size_t pos, std::string_view needle) {
  if (pos + needle.size() > text.size()) return false;
  for (std::size_t i = 0; i < needle.size(); ++i) {
    if (ascii_lower(text[pos + i]) != ascii_lower(needle[i])) return false;
  }
  return true;
}
[[nodiscard]] std::size_t find_ci(std::string_view text, std::size_t from, std::string_view needle) {
  if (needle.empty()) return from <= text.size() ? from : std::string_view::npos;
  for (std::size_t i = from; i + needle.size() <= text.size(); ++i) {
    if (starts_ci(text, i, needle)) return i;
  }
  return std::string_view::npos;
}
[[nodiscard]] bool is_word_char(char ch) {
  return (ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch == '_';
}
[[nodiscard]] std::string replace_all_ci(std::string_view text, std::string_view needle, std::string_view replacement) {
  std::string out;
  std::size_t i = 0;
  while (i < text.size()) {
    if (starts_ci(text, i, needle)) {
      out += replacement;
      i += needle.size();
    } else {
      out.push_back(text[i]);
      ++i;
    }
  }
  return out;
}
[[nodiscard]] bool parse_code_digits(std::string_view digits, int base, std::uint32_t& out) {
  if (digits.empty()) return false;
  std::uint64_t value = 0;
  for (char ch : digits) {
    int digit = -1;
    if (ch >= '0' && ch <= '9') digit = ch - '0';
    else if (ch >= 'a' && ch <= 'f') digit = ch - 'a' + 10;
    else if (ch >= 'A' && ch <= 'F') digit = ch - 'A' + 10;
    if (digit < 0 || digit >= base) return false;
    value = value * static_cast<std::uint64_t>(base) + static_cast<std::uint64_t>(digit);
    if (value > 0x10FFFFULL) return false;
  }
  out = static_cast<std::uint32_t>(value);
  return true;
}
[[nodiscard]] std::string decode_numeric_one(std::string_view text, bool hex) {
  std::string out;
  const std::size_t prefix_len = hex ? 3 : 2;
  std::size_t i = 0;
  while (i < text.size()) {
    if (text[i] == '&' && i + prefix_len < text.size() && text[i + 1] == '#') {
      const bool has_x = hex && (text[i + 2] == 'x' || text[i + 2] == 'X');
      if ((hex && has_x) || (!hex && text[i + 2] >= '0' && text[i + 2] <= '9')) {
        const std::size_t digit_start = i + prefix_len;
        std::size_t end = digit_start;
        while (end < text.size()) {
          const char ch = text[end];
          const bool hex_digit = (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
          const bool dec_digit = ch >= '0' && ch <= '9';
          if (hex ? hex_digit : dec_digit) ++end;
          else break;
        }
        if (end > digit_start && end < text.size() && text[end] == ';') {
          std::uint32_t code = 0;
          if (parse_code_digits(text.substr(digit_start, end - digit_start), hex ? 16 : 10, code)) {
            out += encode_utf8(static_cast<char32_t>(code));
          } else {
            out.append(text.substr(i, end - i + 1));
          }
          i = end + 1;
          continue;
        }
      }
    }
    out.push_back(text[i]);
    ++i;
  }
  return out;
}
[[nodiscard]] std::string decode_entities(std::string_view text) {
  std::string out = decode_numeric_one(text, true);
  out = decode_numeric_one(out, false);
  out = replace_all_ci(out, "&nbsp;", " ");
  out = replace_all_ci(out, "&amp;", "&");
  out = replace_all_ci(out, "&lt;", "<");
  out = replace_all_ci(out, "&gt;", ">");
  out = replace_all_ci(out, "&quot;", "\"");
  out = replace_all_ci(out, "&apos;", "'");
  return out;
}
[[nodiscard]] std::string strip_tags(std::string_view html) {
  std::string out;
  std::size_t i = 0;
  while (i < html.size()) {
    if (html[i] == '<') {
      const std::size_t close = html.find('>', i + 1);
      if (close != std::string_view::npos) {
        out.push_back(' ');
        i = close + 1;
        continue;
      }
    }
    out.push_back(html[i]);
    ++i;
  }
  return out;
}
[[nodiscard]] std::string collapse_ws_trim(std::string_view text) {
  std::string out;
  bool pending = false;
  std::size_t index = 0;
  while (index < text.size()) {
    const std::size_t begin = index;
    const auto cp = next_cp(text, index);
    if (!cp.has_value()) break;
    if (is_ws_cp(static_cast<std::uint32_t>(*cp))) {
      pending = true;
      continue;
    }
    if (pending && !out.empty()) out.push_back(' ');
    pending = false;
    out.append(text, begin, index - begin);
  }
  return out;
}
[[nodiscard]] std::string clean_text(std::string_view html) {
  return collapse_ws_trim(decode_entities(strip_tags(html)));
}
[[nodiscard]] std::string remove_cdata(std::string_view text) {
  std::string out;
  std::size_t i = 0;
  while (i < text.size()) {
    if (text.compare(i, 9, "<![CDATA[") == 0) {
      const std::size_t close = text.find("]]>", i + 9);
      if (close != std::string_view::npos) {
        out.append(text.substr(i + 9, close - (i + 9)));
        i = close + 3;
        continue;
      }
    }
    out.push_back(text[i]);
    ++i;
  }
  return out;
}
[[nodiscard]] std::optional<std::string> tag_text(std::string_view block, std::string_view tag) {
  for (std::size_t i = 0; i + 1 + tag.size() < block.size(); ++i) {
    if (block[i] != '<' || !starts_ci(block, i + 1, tag)) continue;
    if (is_word_char(block[i + 1 + tag.size()])) continue;
    const std::size_t open_end = block.find('>', i + 1 + tag.size());
    if (open_end == std::string_view::npos) continue;
    std::string close_tag = "</" + std::string(tag) + ">";
    const std::size_t close = find_ci(block, open_end + 1, close_tag);
    if (close == std::string_view::npos) continue;
    const std::string inner = remove_cdata(block.substr(open_end + 1, close - (open_end + 1)));
    const std::string cleaned = clean_text(inner);
    if (cleaned.empty()) return std::nullopt;
    return cleaned;
  }
  return std::nullopt;
}
[[nodiscard]] bool next_item(std::string_view xml, std::size_t from, std::size_t& body_start, std::size_t& body_end, std::size_t& next_pos) {
  for (std::size_t i = from; i + 5 < xml.size(); ++i) {
    if (xml[i] != '<' || !starts_ci(xml, i + 1, "item")) continue;
    const std::size_t after = i + 5;
    if (is_word_char(xml[after])) continue;
    const std::size_t open_end = xml.find('>', after);
    if (open_end == std::string_view::npos) continue;
    const std::size_t close = find_ci(xml, open_end + 1, "</item>");
    if (close == std::string_view::npos) continue;
    body_start = open_end + 1;
    body_end = close;
    next_pos = close + 7;
    return true;
  }
  return false;
}
[[nodiscard]] std::int64_t days_from_civil(int y, unsigned m, unsigned d) {
  y -= m <= 2 ? 1 : 0;
  const int era = (y >= 0 ? y : y - 399) / 400;
  const unsigned yoe = static_cast<unsigned>(y - era * 400);
  const unsigned mp = m > 2 ? m - 3 : m + 9;
  const unsigned doy = (153 * mp + 2) / 5 + d - 1;
  const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return static_cast<std::int64_t>(era) * 146097 + static_cast<std::int64_t>(doe) - 719468;
}
void civil_from_days(std::int64_t z, int& y, unsigned& m, unsigned& d) {
  z += 719468;
  const std::int64_t era = (z >= 0 ? z : z - 146096) / 146097;
  const unsigned doe = static_cast<unsigned>(z - era * 146097);
  const unsigned yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
  y = static_cast<int>(yoe) + static_cast<int>(era * 400);
  const unsigned doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
  const unsigned mp = (5 * doy + 2) / 153;
  d = doy - (153 * mp + 2) / 5 + 1;
  m = mp < 10 ? mp + 3 : mp - 9;
  y += m <= 2 ? 1 : 0;
}
[[nodiscard]] bool read_digits(std::string_view text, std::size_t& pos, std::size_t count, int& out) {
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
[[nodiscard]] std::optional<std::int64_t> local_epoch(int year, int month, int day, int hour, int minute, int second) {
  std::tm tm{};
  tm.tm_year = year - 1900;
  tm.tm_mon = month - 1;
  tm.tm_mday = day;
  tm.tm_hour = hour;
  tm.tm_min = minute;
  tm.tm_sec = second;
  tm.tm_isdst = -1;
  const std::time_t time = std::mktime(&tm);
  if (time == static_cast<std::time_t>(-1)) return std::nullopt;
  return static_cast<std::int64_t>(time);
}
[[nodiscard]] std::optional<std::int64_t> parse_iso_date(std::string_view text) {
  std::size_t pos = 0;
  int year = 0, month = 0, day = 0;
  if (!read_digits(text, pos, 4, year)) return std::nullopt;
  if (pos >= text.size() || text[pos] != '-') return std::nullopt;
  ++pos;
  if (!read_digits(text, pos, 2, month)) return std::nullopt;
  if (pos >= text.size() || text[pos] != '-') return std::nullopt;
  ++pos;
  if (!read_digits(text, pos, 2, day)) return std::nullopt;
  if (month < 1 || month > 12 || day < 1 || day > 31) return std::nullopt;
  if (pos == text.size()) {
    return days_from_civil(year, static_cast<unsigned>(month), static_cast<unsigned>(day)) * 86400000LL;
  }
  const char sep = text[pos];
  if (sep != 'T' && sep != 't' && sep != ' ') return std::nullopt;
  ++pos;
  int hour = 0, minute = 0, second = 0, millis = 0;
  if (!read_digits(text, pos, 2, hour)) return std::nullopt;
  if (pos >= text.size() || text[pos] != ':') return std::nullopt;
  ++pos;
  if (!read_digits(text, pos, 2, minute)) return std::nullopt;
  if (pos < text.size() && text[pos] == ':') {
    ++pos;
    if (!read_digits(text, pos, 2, second)) return std::nullopt;
  }
  if (pos < text.size() && text[pos] == '.') {
    ++pos;
    std::size_t digits = 0;
    int scale = 100;
    while (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') {
      if (digits < 3) {
        millis += (text[pos] - '0') * scale;
        scale /= 10;
      }
      ++digits;
      ++pos;
    }
    if (digits == 0) return std::nullopt;
  }
  if (hour > 23 || minute > 59 || second > 59) return std::nullopt;
  bool has_zone = false;
  int offset_seconds = 0;
  if (pos < text.size()) {
    const char ch = text[pos];
    if (ch == 'Z' || ch == 'z') {
      ++pos;
      has_zone = true;
    } else if (ch == '+' || ch == '-') {
      has_zone = true;
      const int sign = ch == '+' ? 1 : -1;
      ++pos;
      int off_hour = 0, off_minute = 0;
      if (!read_digits(text, pos, 2, off_hour)) return std::nullopt;
      if (pos < text.size() && text[pos] == ':') ++pos;
      if (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') {
        if (!read_digits(text, pos, 2, off_minute)) return std::nullopt;
      }
      if (off_hour > 23 || off_minute > 59) return std::nullopt;
      offset_seconds = sign * (off_hour * 3600 + off_minute * 60);
    } else {
      return std::nullopt;
    }
  }
  if (pos != text.size()) return std::nullopt;
  if (has_zone) {
    const std::int64_t days = days_from_civil(year, static_cast<unsigned>(month), static_cast<unsigned>(day));
    const std::int64_t seconds = days * 86400LL + hour * 3600LL + minute * 60LL + second - offset_seconds;
    return seconds * 1000LL + millis;
  }
  const auto local = local_epoch(year, month, day, hour, minute, second);
  if (!local.has_value()) return std::nullopt;
  return *local * 1000LL + millis;
}
[[nodiscard]] bool month_from_name(std::string_view name, int& month) {
  if (name.size() < 3) return false;
  static constexpr const char* MONTHS[] = {"jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"};
  for (int i = 0; i < 12; ++i) {
    if (starts_ci(name, 0, MONTHS[i])) {
      month = i + 1;
      return true;
    }
  }
  return false;
}
[[nodiscard]] std::optional<std::int64_t> parse_rfc_date(std::string_view text) {
  std::size_t pos = 0;
  while (pos < text.size() && text[pos] == ' ') ++pos;
  if (pos + 3 <= text.size() && ((text[pos] >= 'A' && text[pos] <= 'Z') || (text[pos] >= 'a' && text[pos] <= 'z'))) {
    while (pos < text.size() && ((text[pos] >= 'A' && text[pos] <= 'Z') || (text[pos] >= 'a' && text[pos] <= 'z'))) ++pos;
    if (pos < text.size() && text[pos] == ',') ++pos;
    while (pos < text.size() && text[pos] == ' ') ++pos;
  }
  int day = 0;
  if (pos >= text.size() || text[pos] < '0' || text[pos] > '9') return std::nullopt;
  while (pos < text.size() && text[pos] >= '0' && text[pos] <= '9' && day < 100) {
    day = day * 10 + (text[pos] - '0');
    ++pos;
  }
  if (day < 1 || day > 31) return std::nullopt;
  while (pos < text.size() && text[pos] == ' ') ++pos;
  const std::size_t month_start = pos;
  while (pos < text.size() && ((text[pos] >= 'A' && text[pos] <= 'Z') || (text[pos] >= 'a' && text[pos] <= 'z'))) ++pos;
  int month = 0;
  if (!month_from_name(text.substr(month_start, pos - month_start), month)) return std::nullopt;
  while (pos < text.size() && text[pos] == ' ') ++pos;
  const std::size_t year_start = pos;
  int year = 0;
  while (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') {
    year = year * 10 + (text[pos] - '0');
    ++pos;
  }
  const std::size_t year_digits = pos - year_start;
  if (year_digits == 2) year += year < 50 ? 2000 : 1900;
  else if (year_digits != 4) return std::nullopt;
  while (pos < text.size() && text[pos] == ' ') ++pos;
  int hour = 0, minute = 0, second = 0;
  if (!read_digits(text, pos, 2, hour)) {
    if (pos < text.size() && text[pos] >= '0' && text[pos] <= '9') { hour = text[pos] - '0'; ++pos; }
    else return std::nullopt;
  }
  if (pos >= text.size() || text[pos] != ':') return std::nullopt;
  ++pos;
  if (!read_digits(text, pos, 2, minute)) return std::nullopt;
  if (pos < text.size() && text[pos] == ':') {
    ++pos;
    if (!read_digits(text, pos, 2, second)) return std::nullopt;
  }
  if (hour > 23 || minute > 59 || second > 59) return std::nullopt;
  while (pos < text.size() && text[pos] == ' ') ++pos;
  if (pos == text.size()) {
    const auto local = local_epoch(year, month, day, hour, minute, second);
    if (!local.has_value()) return std::nullopt;
    return *local * 1000LL;
  }
  const std::string zone = std::string(text.substr(pos));
  int offset_seconds = 0;
  bool known_zone = true;
  const std::string zone_upper = [&] {
    std::string upper = zone;
    for (char& ch : upper) if (ch >= 'a' && ch <= 'z') ch = static_cast<char>(ch - 32);
    return upper;
  }();
  if (zone_upper == "GMT" || zone_upper == "UTC" || zone_upper == "UT" || zone_upper == "Z") offset_seconds = 0;
  else if (zone_upper == "EST") offset_seconds = -5 * 3600;
  else if (zone_upper == "EDT") offset_seconds = -4 * 3600;
  else if (zone_upper == "CST") offset_seconds = -6 * 3600;
  else if (zone_upper == "CDT") offset_seconds = -5 * 3600;
  else if (zone_upper == "MST") offset_seconds = -7 * 3600;
  else if (zone_upper == "MDT") offset_seconds = -6 * 3600;
  else if (zone_upper == "PST") offset_seconds = -8 * 3600;
  else if (zone_upper == "PDT") offset_seconds = -7 * 3600;
  else if (zone[0] == '+' || zone[0] == '-') {
    const int sign = zone[0] == '+' ? 1 : -1;
    std::size_t zpos = 1;
    int zh = 0, zm = 0;
    if (!read_digits(zone, zpos, 2, zh)) known_zone = false;
    if (zpos < zone.size() && zone[zpos] == ':') ++zpos;
    if (known_zone && zpos < zone.size()) {
      if (!read_digits(zone, zpos, 2, zm)) known_zone = false;
    }
    if (known_zone && zpos == zone.size() && zh <= 23 && zm <= 59) offset_seconds = sign * (zh * 3600 + zm * 60);
    else known_zone = false;
  } else {
    known_zone = false;
  }
  if (!known_zone) return std::nullopt;
  const std::int64_t days = days_from_civil(year, static_cast<unsigned>(month), static_cast<unsigned>(day));
  const std::int64_t seconds = days * 86400LL + hour * 3600LL + minute * 60LL + second - offset_seconds;
  return seconds * 1000LL;
}
[[nodiscard]] std::optional<std::int64_t> parse_date_ms(std::string_view text) {
  const auto iso = parse_iso_date(text);
  if (iso.has_value()) return iso;
  return parse_rfc_date(text);
}
[[nodiscard]] std::string iso_string(std::int64_t ms) {
  std::int64_t days = ms / 86400000LL;
  std::int64_t rem = ms % 86400000LL;
  if (rem < 0) { rem += 86400000LL; --days; }
  int year = 0;
  unsigned month = 0, day = 0;
  civil_from_days(days, year, month, day);
  const int hour = static_cast<int>(rem / 3600000LL);
  const int minute = static_cast<int>((rem % 3600000LL) / 60000LL);
  const int second = static_cast<int>((rem % 60000LL) / 1000LL);
  const int millis = static_cast<int>(rem % 1000LL);
  char buffer[64];
  std::snprintf(buffer, sizeof(buffer), "%04d-%02u-%02uT%02d:%02d:%02d.%03dZ", year, month, day, hour, minute, second, millis);
  return buffer;
}
[[nodiscard]] bool valid_http_url(std::string_view url) {
  return starts_ci(url, 0, "http://") || starts_ci(url, 0, "https://");
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> parseBingRss(std::string_view xml, double maxResults) {
  if (!std::isfinite(maxResults) || maxResults < 1.0) return Json::array();
  Json::Array sources;
  std::size_t pos = 0;
  std::size_t body_start = 0, body_end = 0, next_pos = 0;
  while (static_cast<double>(sources.size()) < maxResults) {
    if (!next_item(xml, pos, body_start, body_end, next_pos)) break;
    pos = next_pos;
    const std::string_view block = xml.substr(body_start, body_end - body_start);
    const auto url = tag_text(block, "link");
    if (!url.has_value() || !valid_http_url(*url)) continue;
    const auto title = tag_text(block, "title");
    const auto snippet = tag_text(block, "description");
    const auto pub_date = tag_text(block, "pubDate");
    std::optional<std::string> published_at;
    if (pub_date.has_value()) {
      const auto parsed = parse_date_ms(*pub_date);
      if (parsed.has_value()) published_at = iso_string(*parsed);
    }
    Json::Object source;
    source.emplace_back("url", Json::string(*url));
    if (title.has_value()) source.emplace_back("title", Json::string(*title));
    if (snippet.has_value()) source.emplace_back("snippet", Json::string(*snippet));
    if (published_at.has_value()) source.emplace_back("publishedAt", Json::string(*published_at));
    sources.push_back(Json::object(std::move(source)));
  }
  return Json::array(std::move(sources));
}
}  // namespace web_search
