// Port of src.terminal.chat.session.turn-view (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <optional>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module turn_view;
namespace turn_view {
namespace {
using cppan::Json;
[[nodiscard]] Json undefined_marker() {
  Json::Object object;
  object.emplace_back("$opaque", Json::string("undefined"));
  return Json::object(std::move(object));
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
[[nodiscard]] bool event_is(const Json& event, std::string_view type) {
  const Json* value = field(event, "type");
  return value != nullptr && value->is_string() && value->as_string() == type;
}
[[nodiscard]] bool event_turn_is(const Json& event, double turn) {
  const Json* data = field(event, "data");
  if (data == nullptr || !data->is_object()) return false;
  const Json* value = data->find("turn");
  return value != nullptr && value->is_number() && value->as_number() == turn;
}
[[nodiscard]] Json range_json(double turn, double from, double to) {
  Json::Object object;
  object.emplace_back("turn", Json::real(turn));
  object.emplace_back("from", Json::real(from));
  object.emplace_back("to", Json::real(to));
  return Json::object(std::move(object));
}
}  // namespace
[[nodiscard]] TurnRangeFast turnViewRangeFast(const cppan::Json& events, double turn) {
  if (!events.is_array()) throw type_error("events is not iterable");
  std::optional<double> from;
  for (const Json& event : events.as_array()) {
    if (event.is_null()) throw type_error("Cannot read properties of null (reading 'type')");
    if (event_is(event, "turn/start") && event_turn_is(event, turn)) {
      const auto seq = to_number(field(event, "seq"));
      if (seq.has_value()) from = *seq;
      continue;
    }
    if (from.has_value() && event_is(event, "turn/end") && event_turn_is(event, turn)) {
      return TurnRangeFast{true, turn, *from, to_number(field(event, "seq")).value_or(0.0)};
    }
  }
  if (!from.has_value()) return TurnRangeFast{false, 0.0, 0.0, 0.0};
  const Json& last = events.as_array().back();
  const auto last_seq = to_number(field(last, "seq"));
  if (!last_seq.has_value()) return TurnRangeFast{false, 0.0, 0.0, 0.0};
  return TurnRangeFast{true, turn, *from, *last_seq};
}
[[nodiscard]] bool withinTurnViewFast(const cppan::Json& event, const cppan::Json& range) {
  if (event.is_null()) throw type_error("Cannot read properties of null (reading 'seq')");
  if (range.is_null()) throw type_error("Cannot read properties of null (reading 'from')");
  if (event.is_object() && range.is_object()) {
    const auto& event_fields = event.as_object();
    const auto& range_fields = range.as_object();
    if (event_fields.size() == 1 && range_fields.size() == 2) {
      if (event_fields[0].first == "seq" && range_fields[0].first == "from" && range_fields[1].first == "to" &&
          event_fields[0].second.is_number() && range_fields[0].second.is_number() &&
          range_fields[1].second.is_number()) {
        const double seq_value = event_fields[0].second.as_number();
        return seq_value >= range_fields[0].second.as_number() && seq_value <= range_fields[1].second.as_number();
      }
    }
  }
  const auto seq = to_number(field(event, "seq"));
  const auto from = to_number(field(range, "from"));
  const auto to = to_number(field(range, "to"));
  if (!seq.has_value() || !from.has_value() || !to.has_value()) return false;
  return *seq >= *from && *seq <= *to;
}
[[nodiscard]] cppan::Result<cppan::Json> turnViewRange(const cppan::Json& events, double turn) {
  try {
    const TurnRangeFast result = turnViewRangeFast(events, turn);
    if (!result.defined) return undefined_marker();
    return range_json(result.turn, result.from, result.to);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<bool> withinTurnView(const cppan::Json& event, const cppan::Json& range) {
  try {
    return withinTurnViewFast(event, range);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace turn_view
