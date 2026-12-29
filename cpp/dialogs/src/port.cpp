// Port of src.terminal.components.dialogs.dialogs (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <charconv>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <ctime>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module dialogs;
namespace dialogs {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] cppan::PortError range_error(std::string m) { return cppan::PortError{"RangeError", std::move(m)}; }
[[nodiscard]] Json js_numbers(Json value) {
  if (value.is_integer()) return Json::real(static_cast<double>(value.as_int()));
  if (value.is_array()) {
    Json::Array items;
    for (const Json& item : value.as_array()) items.push_back(js_numbers(item));
    return Json::array(std::move(items));
  }
  if (value.is_object()) {
    Json::Object fields;
    for (const auto& [name, item] : value.as_object()) fields.emplace_back(name, js_numbers(item));
    return Json::object(std::move(fields));
  }
  return value;
}
[[nodiscard]] std::string js_number(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-Infinity" : "Infinity";
  if (value == 0.0) return "0";
  const bool negative = value < 0;
  const double absolute = std::fabs(value);
  char buffer[64];
  const auto result = std::to_chars(buffer, buffer + sizeof(buffer), absolute, std::chars_format::scientific);
  if (result.ec != std::errc()) return "NaN";
  const std::string scientific(buffer, result.ptr);
  const std::size_t epos = scientific.find('e');
  if (epos == std::string::npos) return scientific;
  std::string digits;
  for (std::size_t i = 0; i < epos; ++i) if (scientific[i] != '.') digits.push_back(scientific[i]);
  while (digits.size() > 1 && digits.back() == '0') digits.pop_back();
  const int exponent = std::stoi(scientific.substr(epos + 1));
  const int n = exponent + 1;
  const std::size_t k = digits.size();
  std::string out;
  if (n > 0 && static_cast<std::size_t>(n) >= k && n <= 21) {
    out = digits;
    out.append(static_cast<std::size_t>(n) - k, '0');
  } else if (n > 0 && n <= 21) {
    out = digits.substr(0, static_cast<std::size_t>(n)) + "." + digits.substr(static_cast<std::size_t>(n));
  } else if (n <= 0 && n > -6) {
    out = "0.";
    out.append(static_cast<std::size_t>(-n), '0');
    out += digits;
  } else {
    out = digits.substr(0, 1);
    if (k > 1) out += "." + digits.substr(1);
    out.push_back('e');
    const int e = n - 1;
    out += e >= 0 ? "+" : "-";
    out += std::to_string(e >= 0 ? e : -e);
  }
  if (negative) out.insert(out.begin(), '-');
  return out;
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_string()) return value->as_string();
  if (value->is_number()) return js_number(value->as_number());
  if (value->is_array()) {
    std::string out;
    for (std::size_t i = 0; i < value->as_array().size(); ++i) {
      if (i != 0) out.push_back(',');
      const Json& item = value->as_array()[i];
      if (item.is_null()) continue;
      out += js_string(&item);
    }
    return out;
  }
  return "[object Object]";
}
[[nodiscard]] const Json* read_field(const Json& value, const char* key) {
  if (value.is_null()) {
    std::string message = "Cannot read properties of null (reading '";
    message += key;
    message += "')";
    throw type_error(std::move(message));
  }
  return value.is_object() ? value.find(key) : nullptr;
}
[[nodiscard]] const Json* field(const Json& value, const char* key) {
  return value.is_object() ? value.find(key) : nullptr;
}
[[nodiscard]] bool strict_equal(const Json* left, const Json* right) {
  if (left == nullptr || right == nullptr) return left == right;
  if (left->is_null() || right->is_null()) return left->is_null() && right->is_null();
  if (left->is_bool() || right->is_bool()) {
    return left->is_bool() && right->is_bool() && left->as_bool() == right->as_bool();
  }
  if (left->is_number() || right->is_number()) {
    return left->is_number() && right->is_number() && left->as_number() == right->as_number();
  }
  if (left->is_string() || right->is_string()) {
    return left->is_string() && right->is_string() && left->as_string() == right->as_string();
  }
  return false;
}
[[nodiscard]] std::string group_digits(std::string_view digits) {
  std::string out;
  const std::size_t first = digits.size() % 3;
  if (first != 0) out.append(digits.substr(0, first));
  for (std::size_t i = first; i < digits.size(); i += 3) {
    if (!out.empty()) out.push_back(',');
    out.append(digits.substr(i, 3));
  }
  if (out.empty()) out = "0";
  return out;
}
[[nodiscard]] std::string to_locale_en(double value) {
  if (std::isnan(value)) return "NaN";
  if (std::isinf(value)) return value < 0 ? "-∞" : "∞";
  const bool negative = std::signbit(value);
  const double absolute = std::fabs(value);
  std::string integer_digits = "0";
  std::string fraction;
  if (absolute != 0.0) {
    char buffer[64];
    const auto result = std::to_chars(buffer, buffer + sizeof(buffer), absolute, std::chars_format::scientific);
    if (result.ec != std::errc()) return "NaN";
    const std::string scientific(buffer, result.ptr);
    const std::size_t epos = scientific.find('e');
    std::string digits;
    for (std::size_t i = 0; i < epos; ++i) if (scientific[i] != '.') digits.push_back(scientific[i]);
    while (digits.size() > 1 && digits.back() == '0') digits.pop_back();
    const int exponent = std::stoi(scientific.substr(epos + 1));
    const int n = exponent + 1;
    std::string fixed;
    if (n <= 0) {
      fixed = "0.";
      fixed.append(static_cast<std::size_t>(-n), '0');
      fixed += digits;
    } else if (static_cast<std::size_t>(n) >= digits.size()) {
      fixed = digits;
      fixed.append(static_cast<std::size_t>(n) - digits.size(), '0');
    } else {
      fixed = digits.substr(0, static_cast<std::size_t>(n)) + "." + digits.substr(static_cast<std::size_t>(n));
    }
    const std::size_t dot = fixed.find('.');
    if (dot == std::string::npos) {
      integer_digits = fixed;
    } else {
      integer_digits = fixed.substr(0, dot);
      fraction = fixed.substr(dot + 1);
    }
    bool round_up = fraction.size() > 3 && fraction[3] >= '5';
    if (fraction.size() > 3) fraction.resize(3);
    if (round_up) {
      bool carried = true;
      for (std::size_t i = fraction.size(); i > 0; --i) {
        if (fraction[i - 1] < '9') {
          ++fraction[i - 1];
          carried = false;
          break;
        }
        fraction[i - 1] = '0';
      }
      if (carried) {
        std::size_t i = integer_digits.size();
        while (i > 0 && integer_digits[i - 1] == '9') {
          integer_digits[i - 1] = '0';
          --i;
        }
        if (i > 0) ++integer_digits[i - 1];
        else integer_digits.insert(integer_digits.begin(), '1');
      }
    }
    while (!fraction.empty() && fraction.back() == '0') fraction.pop_back();
  }
  std::string out;
  if (negative) out.push_back('-');
  out += group_digits(integer_digits);
  if (!fraction.empty()) {
    out.push_back('.');
    out += fraction;
  }
  return out;
}
[[nodiscard]] std::int64_t floor_div(std::int64_t a, std::int64_t b) {
  std::int64_t q = a / b;
  const std::int64_t r = a % b;
  if (r != 0 && ((r < 0) != (b < 0))) --q;
  return q;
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
[[nodiscard]] std::string iso_year(int year) {
  char buffer[32];
  if (year >= 0 && year <= 9999) {
    std::snprintf(buffer, sizeof(buffer), "%04d", year);
  } else {
    std::snprintf(buffer, sizeof(buffer), "%c%06d", year < 0 ? '-' : '+', year < 0 ? -year : year);
  }
  return buffer;
}
[[nodiscard]] std::string pad2(int value) {
  char buffer[8];
  std::snprintf(buffer, sizeof(buffer), "%02d", value);
  return buffer;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> targetLabel(const cppan::Json& target) {
  try {
    const Json* provider = read_field(target, "provider");
    const Json* model = read_field(target, "model");
    return js_string(provider) + "/" + js_string(model);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<std::string> compactTargetLabel(const cppan::Json& target) {
  try {
    const Json* model = read_field(target, "model");
    const Json* effort = read_field(target, "reasoningEffort");
    std::string out = js_string(model);
    if (effort != nullptr) out += " " + js_string(effort);
    return out;
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<cppan::Json> targetReasoningLabel(const cppan::Json& choice, const cppan::Json& effort) {
  try {
    const Json* reasoning = read_field(choice, "reasoning");
    if (reasoning == nullptr || reasoning->is_null()) return js_numbers(effort);
    const Json* efforts = reasoning->is_object() ? reasoning->find("efforts") : nullptr;
    if (efforts == nullptr) return cppan::unexpected(type_error("Cannot read properties of undefined (reading 'find')"));
    if (efforts->is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'find')"));
    if (!efforts->is_array()) return cppan::unexpected(type_error("choice.reasoning?.efforts.find is not a function"));
    for (const Json& candidate : efforts->as_array()) {
      if (candidate.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'id')"));
      const Json* id = field(candidate, "id");
      if (!strict_equal(id, &effort)) continue;
      const Json* name = field(candidate, "name");
      if (name == nullptr || name->is_null()) return js_numbers(effort);
      return js_numbers(*name);
    }
    return js_numbers(effort);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<std::string> formatDiagnosticNumber(double value) {
  return to_locale_en(value);
}
[[nodiscard]] cppan::Result<std::string> formatResumeTimestamp(double value) {
  if (!std::isfinite(value) || std::fabs(value) > 8.64e15) return js_number(value);
  const std::int64_t ms = static_cast<std::int64_t>(std::trunc(value));
  const std::int64_t seconds = floor_div(ms, 1000);
  std::time_t time = static_cast<std::time_t>(seconds);
  std::tm tm{};
  if (localtime_r(&time, &tm) == nullptr) return js_number(value);
  return std::to_string(tm.tm_year + 1900) + "-" + pad2(tm.tm_mon + 1) + "-" + pad2(tm.tm_mday) + " " +
         pad2(tm.tm_hour) + ":" + pad2(tm.tm_min);
}
[[nodiscard]] cppan::Result<std::string> formatDiagnosticTime(double value) {
  if (!std::isfinite(value) || std::fabs(value) > 8.64e15) {
    return cppan::unexpected(range_error("Invalid time value"));
  }
  const std::int64_t ms = static_cast<std::int64_t>(std::trunc(value));
  const std::int64_t seconds = floor_div(ms, 1000);
  const std::int64_t days = floor_div(seconds, 86400);
  const std::int64_t second_of_day = seconds - days * 86400;
  int year = 0;
  unsigned month = 0, day = 0;
  civil_from_days(days, year, month, day);
  const int hour = static_cast<int>(second_of_day / 3600);
  const int minute = static_cast<int>((second_of_day % 3600) / 60);
  const int second = static_cast<int>(second_of_day % 60);
  return iso_year(year) + "-" + pad2(static_cast<int>(month)) + "-" + pad2(static_cast<int>(day)) + " " +
         pad2(hour) + ":" + pad2(minute) + ":" + pad2(second) + " UTC";
}
[[nodiscard]] cppan::Result<std::string> formatDiagnosticCount(double value, std::string_view singular) {
  const std::string count = js_number(value);
  if (value == 1.0) return count + " " + std::string(singular);
  return count + " " + std::string(singular) + "s";
}
}  // namespace dialogs
