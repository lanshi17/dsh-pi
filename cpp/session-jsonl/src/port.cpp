// Port of src.terminal.chat.session.session-jsonl (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module session_jsonl;
namespace session_jsonl {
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
[[nodiscard]] cppan::Result<std::string> renderSessionJsonl(const cppan::Json& events) {
  if (events.is_null()) {
    return cppan::unexpected(
        cppan::PortError{"TypeError", "Cannot read properties of null (reading 'length')"});
  }
  if (!events.is_array()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "events.map is not a function"});
  }
  std::string out;
  for (const cppan::Json& event : events.as_array()) {
    out += cppan::dump(js_json_numbers(event));
    out.push_back('\n');
  }
  return out;
}
}  // namespace session_jsonl
