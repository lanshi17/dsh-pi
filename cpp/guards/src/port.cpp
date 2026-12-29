// Port of src.shared.contracts.guards (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module guards;
namespace guards {
namespace {
using cppan::Json;
[[nodiscard]] Json undefined_marker() {
  Json::Object object;
  object.emplace_back("$opaque", Json::string("undefined"));
  return Json::object(std::move(object));
}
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
}  // namespace
[[nodiscard]] bool isRecordFast(const cppan::Json& value) { return value.is_object(); }
[[nodiscard]] const cppan::Json* recordOfFast(const cppan::Json& value) {
  return value.is_object() ? &value : nullptr;
}
[[nodiscard]] cppan::Result<cppan::Json> isRecord(const cppan::Json& value) {
  return Json::boolean(isRecordFast(value));
}
[[nodiscard]] cppan::Result<cppan::Json> recordOf(const cppan::Json& value) {
  const cppan::Json* record = recordOfFast(value);
  if (record == nullptr) return undefined_marker();
  return js_numbers(*record);
}
}  // namespace guards
