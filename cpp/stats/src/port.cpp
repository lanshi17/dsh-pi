// Port of src.terminal.chat.automation.stats (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstdio>
#include <cstdint>
#include <limits>
#include <string>
#include <string_view>
#include <utility>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module stats;
namespace stats {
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
[[nodiscard]] std::string field_text(const Json* value) {
  if (value == nullptr) return "undefined";
  if (value->is_number()) return number_text(value->as_number());
  if (value->is_string()) return value->as_string();
  if (value->is_null()) return "null";
  if (value->is_bool()) return value->as_bool() ? "true" : "false";
  return "undefined";
}
[[nodiscard]] const Json* property_ptr(const Json* value, std::string_view name) {
  return value != nullptr && value->is_object() ? value->find(name) : nullptr;
}
[[nodiscard]] std::string format_tokens(double value) {
  if (value < 1000.0) return number_text(value);
  if (value < 10000.0) {
    char buffer[64];
    std::snprintf(buffer, sizeof buffer, "%.1fk", value / 1000.0);
    return buffer;
  }
  if (value < 1000000.0) return number_text(std::round(value / 1000.0)) + "k";
  char buffer[64];
  std::snprintf(buffer, sizeof buffer, "%.1fm", value / 1000000.0);
  return buffer;
}
[[nodiscard]] double js_round(double value) { return std::floor(value + 0.5); }
[[nodiscard]] Json row(std::string text) {
  Json::Object object;
  object.emplace_back("text", Json::string(std::move(text)));
  object.emplace_back("selectable", Json::boolean(false));
  return Json::object(std::move(object));
}
[[nodiscard]] Json undefined_marker() {
  Json::Object object;
  object.emplace_back("$opaque", Json::string("undefined"));
  return Json::object(std::move(object));
}
[[nodiscard]] std::string add_space_lines(double input, double output, double reasoning) {
  return "Tokens   input " + format_tokens(input) + " · output " + format_tokens(output) +
         " (reasoning " + format_tokens(reasoning) + ")";
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> computeStats(const cppan::Json& events, const cppan::Json& tokens) {
  if (!events.is_array()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "events is not iterable"});
  }
  double turns = 0, user_messages = 0, assistant_messages = 0, tool_calls = 0;
  std::vector<std::string> steps;
  double first = std::numeric_limits<double>::infinity();
  double last = 0;
  for (const Json& event : events.as_array()) {
    if (!event.is_object()) {
      return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'time')"});
    }
    const Json* time = event.find("time");
    const double stamp = time != nullptr && time->is_number() ? time->as_number()
                                                              : std::numeric_limits<double>::quiet_NaN();
    if (!std::isnan(stamp)) {
      if (stamp < first) first = stamp;
      if (stamp > last) last = stamp;
    } else {
      first = std::numeric_limits<double>::quiet_NaN();
      last = std::numeric_limits<double>::quiet_NaN();
    }
    const Json* type = event.find("type");
    const std::string kind = type != nullptr && type->is_string() ? type->as_string() : "";
    if (kind == "turn/start") {
      turns += 1;
    } else if (kind == "user/message") {
      user_messages += 1;
    } else if (kind == "assistant/message") {
      assistant_messages += 1;
      const Json* data = event.find("data");
      const Json* turn = property_ptr(data, "turn");
      const Json* step = property_ptr(data, "step");
      if (turn != nullptr && turn->is_number() && step != nullptr && step->is_number()) {
        const std::string key = number_text(turn->as_number()) + ":" + number_text(step->as_number());
        if (std::find(steps.begin(), steps.end(), key) == steps.end()) steps.push_back(key);
      }
    } else if (kind == "tool/result") {
      tool_calls += 1;
    }
  }
  if (!tokens.is_object()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'input')"});
  }
  auto number_field = [&](std::string_view name) -> double {
    const Json* found = tokens.find(name);
    if (found == nullptr || !found->is_number()) {
      return std::numeric_limits<double>::quiet_NaN();
    }
    return found->as_number();
  };
  const double input = number_field("input");
  const double output = number_field("output");
  const double reasoning = number_field("reasoning");
  const double cache_read = number_field("cacheRead");
  const double cache_write = number_field("cacheWrite");
  const double web_search = number_field("webSearch");
  const double web_fetch = number_field("webFetch");
  const double image_search = number_field("imageSearch");
  double duration = 0;
  if (!std::isnan(first) && std::isfinite(first) && last > first) duration = last - first;
  const double billed = input + cache_read + cache_write;
  Json cache_rate = undefined_marker();
  if (billed != 0) cache_rate = Json::real(js_round((cache_read / billed) * 100));
  Json::Object result;
  result.emplace_back("turns", Json::real(turns));
  result.emplace_back("steps", Json::real(static_cast<double>(steps.size())));
  result.emplace_back("userMessages", Json::real(user_messages));
  result.emplace_back("assistantMessages", Json::real(assistant_messages));
  result.emplace_back("toolCalls", Json::real(tool_calls));
  result.emplace_back("durationMs", Json::real(duration));
  result.emplace_back("input", Json::real(input));
  result.emplace_back("output", Json::real(output));
  result.emplace_back("reasoning", Json::real(reasoning));
  result.emplace_back("cacheRead", Json::real(cache_read));
  result.emplace_back("cacheWrite", Json::real(cache_write));
  result.emplace_back("cacheHitRate", std::move(cache_rate));
  result.emplace_back("webSearch", Json::real(web_search));
  result.emplace_back("webFetch", Json::real(web_fetch));
  result.emplace_back("imageSearch", Json::real(image_search));
  return Json::object(std::move(result));
}
[[nodiscard]] cppan::Result<std::string> formatDuration(double ms) {
  const double rounded = js_round(ms / 1000.0);
  const double total = rounded < 0 ? 0 : rounded;
  const double minutes = std::floor(total / 60.0);
  const double seconds = std::fmod(total, 60.0);
  if (minutes == 0) return number_text(seconds) + "s";
  std::string secs = number_text(seconds);
  if (secs.size() < 2) secs = "0" + secs;
  return number_text(minutes) + "m " + secs + "s";
}
[[nodiscard]] cppan::Result<cppan::Json> statsRows(const cppan::Json& stats) {
  if (!stats.is_object()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'turns')"});
  }
  auto get = [&](std::string_view name) -> const Json* {
    const Json* found = stats.find(name);
    return found;
  };
  const std::string turns = field_text(get("turns"));
  const std::string steps = field_text(get("steps"));
  const std::string users = field_text(get("userMessages"));
  const std::string assistants = field_text(get("assistantMessages"));
  const std::string tools = field_text(get("toolCalls"));
  const double duration_ms = get("durationMs") != nullptr && get("durationMs")->is_number()
                                 ? get("durationMs")->as_number()
                                 : std::numeric_limits<double>::quiet_NaN();
  const double input = get("input") != nullptr && get("input")->is_number() ? get("input")->as_number() : 0;
  const double output = get("output") != nullptr && get("output")->is_number() ? get("output")->as_number() : 0;
  const double reasoning = get("reasoning") != nullptr && get("reasoning")->is_number() ? get("reasoning")->as_number() : 0;
  const double cache_read = get("cacheRead") != nullptr && get("cacheRead")->is_number() ? get("cacheRead")->as_number() : 0;
  const double cache_write = get("cacheWrite") != nullptr && get("cacheWrite")->is_number() ? get("cacheWrite")->as_number() : 0;
  const double web_search = get("webSearch") != nullptr && get("webSearch")->is_number() ? get("webSearch")->as_number() : 0;
  const double web_fetch = get("webFetch") != nullptr && get("webFetch")->is_number() ? get("webFetch")->as_number() : 0;
  const double image_search = get("imageSearch") != nullptr && get("imageSearch")->is_number() ? get("imageSearch")->as_number() : 0;
  const double rounded = js_round(duration_ms / 1000.0);
  const double total = rounded < 0 ? 0 : rounded;
  std::string elapsed;
  const double minutes = std::floor(total / 60.0);
  const double seconds = std::fmod(total, 60.0);
  const std::string secs_text = number_text(seconds);
  if (minutes == 0) {
    elapsed = secs_text + "s";
  } else {
    elapsed = number_text(minutes) + "m " + (secs_text.size() < 2 ? "0" + secs_text : secs_text) + "s";
  }
  Json::Array rows;
  rows.push_back(row("turns       " + turns));
  rows.push_back(row("steps       " + steps));
  rows.push_back(row("messages    " + users + " user · " + assistants + " assistant"));
  rows.push_back(row("tools       " + tools + " calls"));
  rows.push_back(row("elapsed     " + elapsed));
  rows.push_back(row(add_space_lines(input, output, reasoning)));
  const double billed = input + cache_read + cache_write;
  std::string cache_line = "Cache    read " + format_tokens(cache_read) + " · write " + format_tokens(cache_write);
  if (billed != 0) {
    const double hit = js_round((cache_read / billed) * 100);
    cache_line += " · hit " + number_text(hit) + "%";
  }
  rows.push_back(row(std::move(cache_line)));
  rows.push_back(row("Server   web search " + number_text(web_search) + " · fetch " +
                     number_text(web_fetch) + " · image search " + number_text(image_search)));
  return Json::array(std::move(rows));
}
}  // namespace stats
