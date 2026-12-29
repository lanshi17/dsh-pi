// Port of src.terminal.chat.session.window (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstdint>
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module window;
namespace window {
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
[[nodiscard]] const Json* field(const Json& value, std::string_view key) {
  return value.is_object() ? value.find(key) : nullptr;
}
[[nodiscard]] std::optional<double> to_number(const Json* value) {
  if (value == nullptr) return std::nullopt;
  switch (value->kind()) {
    case Json::Kind::Null: return 0.0;
    case Json::Kind::Bool: return value->as_bool() ? 1.0 : 0.0;
    case Json::Kind::Int:
    case Json::Kind::Real: return value->as_number();
    case Json::Kind::String:
    case Json::Kind::Array:
    case Json::Kind::Object: return std::nullopt;
  }
  return std::nullopt;
}
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> lastSeq(const cppan::Json& events) {
  if (!events.is_array()) return cppan::unexpected(type_error("events.at is not a function"));
  const auto& items = events.as_array();
  if (items.empty()) return undefined_marker();
  const Json* seq = field(items.back(), "seq");
  if (seq == nullptr) return undefined_marker();
  return js_numbers(*seq);
}
[[nodiscard]] cppan::Result<cppan::Json> eventsAfterSeq(const cppan::Json& events,
                                                        const cppan::Json& clearedThrough) {
  if (!events.is_array()) return cppan::unexpected(type_error("events.filter is not a function"));
  const auto threshold = to_number(&clearedThrough);
  Json::Array kept;
  for (const Json& event : events.as_array()) {
    if (event.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'seq')"));
    const auto seq = to_number(field(event, "seq"));
    if (!threshold.has_value() || !seq.has_value() || !(*seq > *threshold)) continue;
    kept.push_back(js_numbers(event));
  }
  return Json::array(std::move(kept));
}
}  // namespace window
