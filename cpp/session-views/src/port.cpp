// Port of src.terminal.chat.session.session-views (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdint>
#include <ctime>
#include <limits>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module session_views;
namespace session_views {
namespace {
using cppan::Json;
[[nodiscard]] std::string number_text(double value) {
  if (!std::isfinite(value)) return std::isnan(value) ? "NaN" : value > 0 ? "Infinity" : "-Infinity";
  if (value == 0.0) return "0";
  if (std::trunc(value) == value && std::fabs(value) < 1e15) {
    return std::to_string(static_cast<std::int64_t>(value));
  }
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%.15g", value);
  return buffer;
}
[[nodiscard]] std::string js_string(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  if (value->is_number()) return number_text(value->as_number());
  return "[object Object]";
}
[[nodiscard]] double js_round(double value) {
  if (!std::isfinite(value)) return value;
  return std::floor(value + 0.5);
}
[[nodiscard]] std::string format_tokens(double value) {
  if (value < 1000.0) return number_text(value);
  if (value < 10000.0) {
    char buffer[64];
    std::snprintf(buffer, sizeof buffer, "%.1fk", value / 1000.0);
    return buffer;
  }
  if (value < 1000000.0) return number_text(js_round(value / 1000.0)) + "k";
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%.1fm", value / 1000000.0);
  return buffer;
}
[[nodiscard]] Json real_number(const Json* value) {
  if (value != nullptr && value->is_number()) return Json::real(value->as_number());
  return Json::object({{"$opaque", Json::string("undefined")}});
}
[[nodiscard]] Json row(std::string text, bool selectable, const char* tone) {
  Json::Object object;
  object.emplace_back("text", Json::string(std::move(text)));
  if (tone != nullptr) object.emplace_back("tone", Json::string(tone));
  object.emplace_back("selectable", Json::boolean(selectable));
  return Json::object(std::move(object));
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] std::string clock_label(double at) {
  const std::time_t seconds = static_cast<std::time_t>(std::floor(at / 1000.0));
  std::tm parts{};
  localtime_r(&seconds, &parts);
  char buffer[16];
  std::snprintf(buffer, sizeof buffer, "%02d:%02d:%02d", parts.tm_hour, parts.tm_min, parts.tm_sec);
  return buffer;
}
[[nodiscard]] double field_number(const Json* value, std::string_view name, double fallback) {
  if (value == nullptr || !value->is_object()) return fallback;
  const Json* field = value->find(name);
  return field != nullptr && field->is_number() ? field->as_number() : fallback;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> traceEntries(const cppan::Json& events, const cppan::Json& limit) {
  if (!events.is_array()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'length')"));
  const auto& list = events.as_array();
  double count = 0.0;
  if (limit.is_number()) count = limit.as_number();
  else if (limit.is_bool()) count = limit.as_bool() ? 1.0 : 0.0;
  else if (limit.is_string()) count = std::numeric_limits<double>::quiet_NaN();
  double start = static_cast<double>(list.size()) - count;
  if (std::isnan(start)) start = 0.0;
  if (start < 0.0) start = 0.0;
  const double truncated = std::floor(start);
  const std::size_t begin = truncated >= static_cast<double>(list.size()) ? list.size()
                            : static_cast<std::size_t>(truncated);
  Json::Array result;
  for (std::size_t index = begin; index < list.size(); ++index) {
    const Json& event = list[index];
    if (!event.is_object()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'seq')"));
    Json::Object entry;
    entry.emplace_back("seq", real_number(event.find("seq")));
    const Json* type = event.find("type");
    entry.emplace_back("type", type != nullptr && type->is_string() ? Json::string(type->as_string())
                                                                    : Json::object({{"$opaque", Json::string("undefined")}}));
    entry.emplace_back("at", real_number(event.find("time")));
    result.push_back(Json::object(std::move(entry)));
  }
  return Json::array(std::move(result));
}
[[nodiscard]] cppan::Result<std::string> clockLabel(double at) { return clock_label(at); }
[[nodiscard]] cppan::Result<cppan::Json> traceRows(const cppan::Json& entries) {
  if (!entries.is_array()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'map')"));
  Json::Array rows;
  for (const Json& entry : entries.as_array()) {
    if (!entry.is_object()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'seq')"));
    const Json* seq = entry.find("seq");
    std::string prefix = js_string(seq);
    if (prefix.size() < 5) prefix = std::string(5 - prefix.size(), ' ') + prefix;
    const double at = field_number(&entry, "at", 0.0);
    const Json* type = entry.find("type");
    rows.push_back(row(prefix + "  " + clock_label(at) + "  " + js_string(type), false, nullptr));
  }
  return Json::array(std::move(rows));
}
[[nodiscard]] cppan::Result<cppan::Json> timelineRows(const cppan::Json& choices, const cppan::Json& clock) {
  if (!choices.is_array()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'map')"));
  if (choices.as_array().empty()) return Json::array();
  (void)clock;
  return cppan::unexpected(type_error("clock is not a function"));
}
[[nodiscard]] cppan::Result<cppan::Json> jobRows(const cppan::Json& jobs, const cppan::Json& clock) {
  if (!jobs.is_array()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'map')"));
  if (jobs.as_array().empty()) return Json::array();
  (void)clock;
  return cppan::unexpected(type_error("clock is not a function"));
}
[[nodiscard]] cppan::Result<std::string> tokenSummary(const cppan::Json& totals, const cppan::Json& context) {
  if (context.is_null() || !context.is_object()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'used')"));
  }
  const Json* used = context.find("used");
  const Json* window = context.find("window");
  const bool used_defined = used != nullptr;
  const std::string used_text = used_defined ? format_tokens(used->as_number()) : "unknown";
  if (!totals.is_object()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'input')"));
  }
  auto number_field = [&](std::string_view name) -> double {
    const Json* found = totals.find(name);
    return found != nullptr && found->is_number() ? found->as_number()
           : std::numeric_limits<double>::quiet_NaN();
  };
  const double input = number_field("input");
  const double output = number_field("output");
  const double reasoning = number_field("reasoning");
  const double cache_read = number_field("cacheRead");
  const double cache_write = number_field("cacheWrite");
  const double web_search = number_field("webSearch");
  const double web_fetch = number_field("webFetch");
  const double image_search = number_field("imageSearch");
  std::string result = "Tokens   input " + format_tokens(input) + " · output " + format_tokens(output) +
                       " (reasoning " + format_tokens(reasoning) + ")\n";
  result += "Cache    read " + format_tokens(cache_read) + " · write " + format_tokens(cache_write);
  const double billed = input + cache_read + cache_write;
  if (billed != 0.0) result += " · hit " + number_text(js_round((cache_read / billed) * 100.0)) + "%";
  result += "\nServer   web search " + number_text(web_search) + " · fetch " + number_text(web_fetch) +
            " · image search " + number_text(image_search) + "\n";
  if (window == nullptr || !used_defined) {
    result += "Context  " + used_text + " (window unknown)";
  } else {
    const double window_value = window->as_number();
    const double percent = js_round((used->as_number() / window_value) * 100.0);
    result += "Context  " + used_text + " / " + format_tokens(window_value) + " (" +
              number_text(percent) + "%)";
  }
  return result;
}
[[nodiscard]] cppan::Result<std::vector<std::string>> tipLines(const cppan::Json& tips) {
  if (!tips.is_array()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'map')"));
  std::vector<std::string> lines;
  for (const Json& tip : tips.as_array()) lines.push_back("- " + js_string(&tip));
  return lines;
}
}  // namespace session_views
