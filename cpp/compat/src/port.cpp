// Port of src.terminal.core.compat (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstdint>
#include <string>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module compat;
namespace compat {
namespace {
using cppan::Json;
[[nodiscard]] std::string number_text(double value) {
  if (!std::isfinite(value)) return std::isnan(value) ? "NaN" : value > 0 ? "Infinity" : "-Infinity";
  if (value == 0.0) return "0";
  if (std::trunc(value) == value && std::fabs(value) < 1e15) {
    return std::to_string(static_cast<std::int64_t>(value));
  }
  return std::to_string(value);
}
[[nodiscard]] std::string value_text(const Json& value, bool in_array = false) {
  if (value.is_null()) return in_array ? "" : "null";
  if (value.is_string()) return value.as_string();
  if (value.is_bool()) return value.as_bool() ? "true" : "false";
  if (value.is_number()) return number_text(value.as_number());
  if (value.is_array()) {
    std::string joined;
    bool first = true;
    for (const Json& item : value.as_array()) {
      if (!first) joined += ",";
      first = false;
      joined += value_text(item, true);
    }
    return joined;
  }
  if (value.is_object()) return "[object Object]";
  return "undefined";
}
}  // namespace
[[nodiscard]] cppan::Result<bool> isCompactCheckpointSource(const cppan::Json& source) {
  if (!source.is_object()) return false;
  const Json* kind = source.find("kind");
  return kind != nullptr && kind->is_string() && kind->as_string() == "compact-checkpoint";
}
[[nodiscard]] cppan::Result<cppan::Json> assertNever(const cppan::Json& value, const cppan::Json& context) {
  std::string message = "Unexpected variant in " + value_text(context) + ": " + value_text(value);
  return cppan::unexpected(cppan::PortError{"Error", std::move(message)});
}
}  // namespace compat
