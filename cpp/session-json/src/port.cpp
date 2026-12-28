// Port of src.terminal.chat.session.session-json (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module session_json;
namespace session_json {
namespace {
using cppan::Json;
[[nodiscard]] Json js_json_numbers(Json value) {
  if (value.is_real()) {
    const double number = value.as_real();
    if (!std::isfinite(number)) return Json::null();
    if (number == 0.0) return Json::integer(0);
    if (std::trunc(number) == number && std::fabs(number) <= 9007199254740991.0) {
      return Json::integer(static_cast<std::int64_t>(number));
    }
    return value;
  }
  if (value.is_array()) {
    Json::Array items;
    for (const Json& item : value.as_array()) items.push_back(js_json_numbers(item));
    return Json::array(std::move(items));
  }
  if (value.is_object()) {
    Json::Object fields;
    for (const auto& [name, item] : value.as_object()) fields.emplace_back(name, js_json_numbers(item));
    return Json::object(std::move(fields));
  }
  return value;
}
}  // namespace
[[nodiscard]] cppan::Result<std::string> renderSessionJson(const cppan::Json& events,
                                                           const cppan::Json& meta) {
  Json::Object document;
  bool has_events = false;
  if (meta.is_object()) {
    for (const auto& [name, value] : meta.as_object()) {
      if (name == "events") {
        document.emplace_back(name, js_json_numbers(events));
        has_events = true;
      } else {
        document.emplace_back(name, js_json_numbers(value));
      }
    }
  }
  if (!has_events) document.emplace_back("events", js_json_numbers(events));
  std::string body = cppan::dump(cppan::Json::object(std::move(document)), true);
  body.push_back('\n');
  return body;
}
}  // namespace session_json
