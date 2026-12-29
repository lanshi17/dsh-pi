// Port of src.terminal.chat.automation.automation-time (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdlib>
#include <ctime>
#include <limits>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module automation_time;
namespace automation_time {
namespace {
using cppan::Json;
constexpr std::string_view USAGE = "Usage: /schedule [in] 10m <prompt> | [at] HH:MM or ISO date-time <prompt> | reset <prompt> | list | cancel <id|all>";
constexpr std::string_view NO_RESET = "No future rate-limit reset reported by the provider. Use /schedule in 10m <prompt> or specify a time.";
[[nodiscard]] bool is_ws_cp(std::uint32_t cp) {
  return cp == 0x09 || cp == 0x0A || cp == 0x0B || cp == 0x0C || cp == 0x0D || cp == 0x20 || cp == 0xA0 ||
         cp == 0x1680 || cp == 0x2028 || cp == 0x2029 || cp == 0x202F || cp == 0x205F || cp == 0x3000 ||
         cp == 0xFEFF || (cp >= 0x2000 && cp <= 0x200A);
}
[[nodiscard]] std::optional<char32_t> next_cp(std::string_view text, std::size_t& index) {
  if (index >= text.size()) return std::nullopt;
  const unsigned char first = static_cast<unsigned char>(text[index]);
  const std::size_t length = first < 0x80 ? 1 : (first & 0xE0) == 0xC0 ? 2 : (first & 0xF0) == 0xE0 ? 3 : (first & 0xF8) == 0xF0 ? 4 : 0;
  if (length == 0 || index + length > text.size()) { ++index; return static_cast<char32_t>(first); }
  char32_t cp = length == 1 ? static_cast<char32_t>(first) : static_cast<char32_t>(first & (length == 2 ? 0x1F : length == 3 ? 0x0F : 0x07));
  for (std::size_t off = 0; off < length; ++off) {
    const unsigned char next = static_cast<unsigned char>(text[index + off]);
    if (off > 0 && (next & 0xC0) != 0x80) { ++index; return static_cast<char32_t>(first); }
    if (off > 0) cp = (cp << 6) | static_cast<char32_t>(next & 0x3F);
  }
  index += length;
  return cp;
}
[[nodiscard]] bool is_ws_at(std::string_view text, std::size_t index) {
  std::size_t probe = index; const auto cp = next_cp(text, probe);
  return cp.has_value() && is_ws_cp(static_cast<std::uint32_t>(*cp));
}
[[nodiscard]] std::size_t ws_end(std::string_view text, std::size_t index) {
  while (index < text.size()) {
    std::size_t probe = index; const auto cp = next_cp(text, probe);
    if (!cp.has_value() || !is_ws_cp(static_cast<std::uint32_t>(*cp))) break;
    index = probe;
  }
  return index;
}
[[nodiscard]] std::size_t nonws_end(std::string_view text, std::size_t index) {
  while (index < text.size()) {
    std::size_t probe = index; const auto cp = next_cp(text, probe);
    if (!cp.has_value()) { ++index; continue; }
    if (is_ws_cp(static_cast<std::uint32_t>(*cp))) break;
    index = probe;
  }
  return index;
}
[[nodiscard]] bool digit(char ch) { return ch >= '0' && ch <= '9'; }
[[nodiscard]] bool ascii_lower_eq(std::string_view text, std::string_view expected) {
  if (text.size() != expected.size()) return false;
  for (std::size_t i = 0; i < text.size(); ++i) {
    char ch = text[i]; if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch + 32);
    if (ch != expected[i]) return false;
  }
  return true;
}
[[nodiscard]] double js_to_number(const Json& value) {
  if (value.is_null()) return 0.0;
  if (value.is_bool()) return value.as_bool() ? 1.0 : 0.0;
  if (value.is_number()) return value.as_number();
  if (value.is_string()) {
    const std::string& str = value.as_string(); std::size_t start = 0, end = str.size();
    auto ws = [](char ch) { return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\v' || ch == '\f'; };
    while (start < end && ws(str[start])) ++start;
    while (end > start && ws(str[end - 1])) --end;
    const std::string trimmed = str.substr(start, end - start);
    if (trimmed.empty()) return 0.0;
    char* finish = nullptr; const double parsed = std::strtod(trimmed.c_str(), &finish);
    if (finish != nullptr && *finish == '\0') return parsed;
  }
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] std::optional<double> parse_duration(std::string_view token) {
  std::size_t pos = 0; double total = 0.0; bool any = false;
  while (pos < token.size()) {
    if (!digit(token[pos])) return std::nullopt;
    const std::size_t number_start = pos;
    while (pos < token.size() && digit(token[pos])) ++pos;
    if (pos < token.size() && token[pos] == '.' && pos + 1 < token.size() && digit(token[pos + 1])) { ++pos; while (pos < token.size() && digit(token[pos])) ++pos; }
    const std::size_t unit_pos = pos; double unit = 0.0;
    if (pos + 1 < token.size() && (token[pos] == 'm' || token[pos] == 'M') && (token[pos + 1] == 's' || token[pos + 1] == 'S')) { unit = 1.0; pos += 2; }
    else if (pos < token.size()) {
      char lower = token[pos]; if (lower >= 'A' && lower <= 'Z') lower = static_cast<char>(lower + 32);
      if (lower == 'd') unit = 86400000.0; else if (lower == 'h') unit = 3600000.0; else if (lower == 'm') unit = 60000.0; else if (lower == 's') unit = 1000.0; else return std::nullopt;
      ++pos;
    } else return std::nullopt;
    const std::string number(token.substr(number_start, unit_pos - number_start));
    char* finish = nullptr; const double value = std::strtod(number.c_str(), &finish);
    if (finish == nullptr || *finish != '\0') return std::nullopt;
    total += value * unit; any = true;
  }
  if (!any || !(total > 0.0) || !std::isfinite(total)) return std::nullopt;
  return std::ceil(total);
}
[[nodiscard]] std::int64_t floor_div(std::int64_t a, std::int64_t b) {
  std::int64_t q = a / b; const std::int64_t r = a % b;
  if (r != 0 && ((r < 0) != (b < 0))) --q;
  return q;
}
[[nodiscard]] bool leap_year(int year) { return year % 4 == 0 && (year % 100 != 0 || year % 400 == 0); }
[[nodiscard]] int days_in_month(int year, int month) {
  static constexpr int DAYS[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  return month == 2 && leap_year(year) ? 29 : DAYS[month - 1];
}
[[nodiscard]] std::int64_t days_from_civil(int y, unsigned m, unsigned d) {
  y -= m <= 2 ? 1 : 0; const int era = (y >= 0 ? y : y - 399) / 400;
  const unsigned yoe = static_cast<unsigned>(y - era * 400); const unsigned mp = m > 2 ? m - 3 : m + 9;
  const unsigned doy = (153 * mp + 2) / 5 + d - 1; const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return static_cast<std::int64_t>(era) * 146097 + static_cast<std::int64_t>(doe) - 719468;
}
[[nodiscard]] bool parse_uint(std::string_view text, std::size_t at, std::size_t count, int& out) {
  if (at + count > text.size()) return false;
  int value = 0; for (std::size_t i = 0; i < count; ++i) { if (!digit(text[at + i])) return false; value = value * 10 + (text[at + i] - '0'); }
  out = value; return true;
}
[[nodiscard]] std::optional<double> wall_clock(std::string_view token, double now) {
  std::size_t pos = 0; while (pos < token.size() && pos < 2 && digit(token[pos])) ++pos;
  if (pos > 0 && pos < token.size() && token[pos] == ':') {
    int hours = 0; for (std::size_t i = 0; i < pos; ++i) hours = hours * 10 + (token[i] - '0');
    ++pos; if (pos + 2 > token.size() || !digit(token[pos]) || !digit(token[pos + 1])) return std::nullopt;
    const int minutes = (token[pos] - '0') * 10 + (token[pos + 1] - '0'); pos += 2; int seconds = 0;
    if (pos < token.size()) {
      if (token[pos] != ':') return std::nullopt;
      ++pos;
      if (pos + 2 > token.size() || !digit(token[pos]) || !digit(token[pos + 1])) return std::nullopt;
      seconds = (token[pos] - '0') * 10 + (token[pos + 1] - '0'); pos += 2;
    }
    if (pos != token.size() || hours > 23 || minutes > 59 || seconds > 59) return std::nullopt;
    if (!std::isfinite(now) || std::fabs(now) > 8.64e15) return std::nullopt;
    const std::int64_t ms = static_cast<std::int64_t>(std::trunc(now)); const std::int64_t sec = floor_div(ms, 1000);
    std::time_t time = static_cast<std::time_t>(sec); std::tm base{};
    if (localtime_r(&time, &base) == nullptr) return std::nullopt;
    const int elapsed = base.tm_hour * 3600 + base.tm_min * 60 + base.tm_sec; const int target = hours * 3600 + minutes * 60 + seconds;
    std::tm wanted{}; wanted.tm_year = base.tm_year; wanted.tm_mon = base.tm_mon; wanted.tm_mday = base.tm_mday + (target <= elapsed ? 1 : 0);
    wanted.tm_hour = hours; wanted.tm_min = minutes; wanted.tm_sec = seconds; wanted.tm_isdst = -1;
    const std::time_t result = std::mktime(&wanted);
    if (result == static_cast<std::time_t>(-1)) return std::nullopt;
    std::tm check{}; if (localtime_r(&result, &check) == nullptr) return std::nullopt;
    if (check.tm_hour != hours || check.tm_min != minutes) return std::nullopt;
    return static_cast<double>(result) * 1000.0;
  }
  if (token.size() < 16) return std::nullopt;
  int year = 0, month = 0, day = 0;
  if (!parse_uint(token, 0, 4, year) || token[4] != '-' || !parse_uint(token, 5, 2, month) || token[7] != '-' || !parse_uint(token, 8, 2, day)) return std::nullopt;
  const char sep = token[10]; if (sep != 'T' && sep != 't' && sep != ' ') return std::nullopt;
  int hour = 0, minute = 0, second = 0, millis = 0;
  if (!parse_uint(token, 11, 2, hour) || token[13] != ':' || !parse_uint(token, 14, 2, minute)) return std::nullopt;
  if (hour > 23 || minute > 59) return std::nullopt;
  pos = 16;
  if (pos < token.size() && token[pos] == ':') { ++pos; if (!parse_uint(token, pos, 2, second) || second > 59) return std::nullopt; pos += 2; }
  if (pos < token.size() && token[pos] == '.') {
    ++pos; const std::size_t frac_start = pos;
    while (pos < token.size() && pos - frac_start < 3 && digit(token[pos])) ++pos;
    if (pos == frac_start || (pos < token.size() && digit(token[pos]))) return std::nullopt;
    const std::string_view frac = token.substr(frac_start, pos - frac_start);
    if (frac.size() == 1) millis = (frac[0] - '0') * 100;
    else if (frac.size() == 2) millis = (frac[0] - '0') * 100 + (frac[1] - '0') * 10;
    else millis = (frac[0] - '0') * 100 + (frac[1] - '0') * 10 + (frac[2] - '0');
  }
  if (month < 1 || month > 12 || day < 1 || day > days_in_month(year, month)) return std::nullopt;
  bool has_zone = false; int offset_seconds = 0;
  if (pos < token.size()) {
    has_zone = true; const char ch = token[pos];
    if (ch == 'Z' || ch == 'z') ++pos;
    else if (ch == '+' || ch == '-') {
      const int sign = ch == '+' ? 1 : -1; ++pos; int off_h = 0, off_m = 0;
      if (!parse_uint(token, pos, 2, off_h)) return std::nullopt;
      pos += 2;
      if (pos >= token.size() || token[pos] != ':') return std::nullopt;
      ++pos;
      if (!parse_uint(token, pos, 2, off_m)) return std::nullopt;
      pos += 2;
      if (off_h > 23 || off_m > 59) return std::nullopt;
      offset_seconds = sign * (off_h * 3600 + off_m * 60);
    } else return std::nullopt;
  }
  if (pos != token.size()) return std::nullopt;
  if (has_zone) {
    const std::int64_t days = days_from_civil(year, static_cast<unsigned>(month), static_cast<unsigned>(day));
    const std::int64_t seconds = days * 86400LL + hour * 3600LL + minute * 60LL + second - offset_seconds;
    return static_cast<double>(seconds) * 1000.0 + millis;
  }
  std::tm wanted{}; wanted.tm_year = year - 1900; wanted.tm_mon = month - 1; wanted.tm_mday = day;
  wanted.tm_hour = hour; wanted.tm_min = minute; wanted.tm_sec = second; wanted.tm_isdst = -1;
  const std::time_t result = std::mktime(&wanted);
  if (result == static_cast<std::time_t>(-1)) return std::nullopt;
  std::tm check{}; if (localtime_r(&result, &check) == nullptr) return std::nullopt;
  if (check.tm_hour != hour || check.tm_min != minute) return std::nullopt;
  return static_cast<double>(result) * 1000.0 + millis;
}
[[nodiscard]] bool try_separator(std::string_view input, std::size_t after_token, std::string& prompt) {
  const std::size_t end = ws_end(input, after_token);
  if (end == after_token) return false;
  if (end < input.size()) { prompt = std::string(input.substr(end)); return true; }
  std::size_t last_start = after_token, index = after_token, count = 0;
  while (index < input.size()) {
    last_start = index; std::size_t probe = index; const auto cp = next_cp(input, probe);
    if (!cp.has_value()) break;
    index = probe; ++count;
  }
  if (count < 2) return false;
  prompt = std::string(input.substr(last_start)); return true;
}
[[nodiscard]] bool parse_tail(std::string_view input, std::size_t pos, std::string& token, std::string& prompt) {
  if (pos + 11 < input.size() && digit(input[pos]) && digit(input[pos + 1]) && digit(input[pos + 2]) &&
      digit(input[pos + 3]) && input[pos + 4] == '-' && digit(input[pos + 5]) && digit(input[pos + 6]) &&
      input[pos + 7] == '-' && digit(input[pos + 8]) && digit(input[pos + 9]) && input[pos + 10] == ' ' && !is_ws_at(input, pos + 11)) {
    const std::size_t run_end = nonws_end(input, pos + 11); std::string tail_prompt;
    if (try_separator(input, run_end, tail_prompt)) { token = std::string(input.substr(pos, run_end - pos)); prompt = std::move(tail_prompt); return true; }
  }
  if (pos >= input.size() || is_ws_at(input, pos)) return false;
  const std::size_t run_end = nonws_end(input, pos); std::string tail_prompt;
  if (!try_separator(input, run_end, tail_prompt)) return false;
  token = std::string(input.substr(pos, run_end - pos)); prompt = std::move(tail_prompt); return true;
}
[[nodiscard]] bool match_schedule(std::string_view input, std::string& mode, std::string& token, std::string& prompt) {
  for (const std::string_view word : {"in", "after", "at"}) {
    if (input.size() < word.size()) continue;
    bool match = true;
    for (std::size_t i = 0; i < word.size(); ++i) {
      char ch = input[i]; if (ch >= 'A' && ch <= 'Z') ch = static_cast<char>(ch + 32);
      if (ch != word[i]) { match = false; break; }
    }
    if (!match) continue;
    const std::size_t after = ws_end(input, word.size());
    if (after > word.size()) {
      std::string t, p;
      if (parse_tail(input, after, t, p)) { mode = std::string(word); token = std::move(t); prompt = std::move(p); return true; }
      break;
    }
  }
  std::string t, p;
  if (!parse_tail(input, 0, t, p)) return false;
  mode.clear(); token = std::move(t); prompt = std::move(p); return true;
}
[[nodiscard]] Json error_json(std::string message) {
  Json::Object out; out.emplace_back("error", Json::string(std::move(message))); return Json::object(std::move(out));
}
[[nodiscard]] Json usage_error() { return error_json(std::string(USAGE)); }
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> parseSchedule(std::string_view input, double now, const cppan::Json& resetAt) {
  std::string mode, token, prompt;
  if (!match_schedule(input, mode, token, prompt)) return usage_error();
  bool due_defined = false; double due = 0.0;
  if (mode.empty() && ascii_lower_eq(token, "reset")) {
    if (resetAt.is_null()) return 0.0 <= now ? error_json(std::string(NO_RESET)) : usage_error();
    if (!resetAt.is_number()) return js_to_number(resetAt) <= now ? error_json(std::string(NO_RESET)) : usage_error();
    const double value = resetAt.as_number();
    if (value <= now) return error_json(std::string(NO_RESET));
    due = value; due_defined = true;
  } else {
    std::optional<double> delay; if (mode != "at") delay = parse_duration(token);
    if (delay.has_value()) { due = now + *delay; due_defined = true; }
    else if (mode.empty() || mode == "at") { const auto wall = wall_clock(token, now); if (wall.has_value()) { due = *wall; due_defined = true; } }
  }
  if (!due_defined || !std::isfinite(due) || due > 8.64e15) return usage_error();
  if (due <= now) return error_json("Choose a time in the future.");
  Json::Object out; out.emplace_back("due", Json::real(due)); out.emplace_back("prompt", Json::string(std::move(prompt)));
  return Json::object(std::move(out));
}
[[nodiscard]] const cppan::Json* parseScheduleFast(std::string_view input, double now, const cppan::Json& resetAt) {
  if (input.empty()) { static const cppan::Json value = usage_error(); return &value; }
  static thread_local cppan::Json storage; const cppan::Result<cppan::Json> built = parseSchedule(input, now, resetAt); if (!built.has_value()) throw built.error(); storage = *built; return &storage; }
}  // namespace automation_time
