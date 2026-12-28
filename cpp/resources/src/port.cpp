// Port of src.orchestration.swarm.resources (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <algorithm>
#include <cmath>
#include <cstddef>
#include <cstdlib>
#include <limits>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module resources;
namespace resources {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
[[nodiscard]] Json opaque_number(const char* text) { return Json::object({{"$opaque", Json::string(text)}}); }
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] double to_number(const Json* value) {
  if (value == nullptr) return std::numeric_limits<double>::quiet_NaN();
  if (value->is_null()) return 0.0;
  if (value->is_number()) return value->as_number();
  if (value->is_bool()) return value->as_bool() ? 1.0 : 0.0;
  if (value->is_string()) {
    const std::string& text = value->as_string();
    char* end = nullptr;
    const double number = std::strtod(text.c_str(), &end);
    if (end == text.c_str() || *end != '\0') return std::numeric_limits<double>::quiet_NaN();
    return number;
  }
  return std::numeric_limits<double>::quiet_NaN();
}
[[nodiscard]] Json number_json(double value) {
  if (std::isnan(value)) return opaque_number("NaN");
  if (std::isinf(value)) return opaque_number(value < 0 ? "-Infinity" : "Infinity");
  return Json::real(value);
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> memoryAdmission(const cppan::Json& input) {
  if (input.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'budgetMiB')"));
  const double budget = to_number(get(input, "budgetMiB"));
  const double observed = to_number(get(input, "observedMiB"));
  const double reserved = to_number(get(input, "reservedNotObservedMiB"));
  const double headroom = to_number(get(input, "headroomMiB"));
  double available = budget - observed - reserved - headroom;
  if (std::isnan(available)) available = std::numeric_limits<double>::quiet_NaN();
  else available = std::max(0.0, available);
  const double estimate = to_number(get(input, "estimatedIncrementMiB"));
  if (!std::isfinite(estimate) || estimate <= 0.0) {
    return Json::object({{"availableMiB", number_json(available)}, {"admitted", Json::real(0.0)}, {"reason", Json::string("unknown-estimate")}});
  }
  const double admitted_value = std::floor(available / estimate);
  if (std::isnan(admitted_value) || !(admitted_value > 0.0)) {
    return Json::object({{"availableMiB", number_json(available)}, {"admitted", Json::real(0.0)}, {"reason", Json::string("insufficient-memory")}});
  }
  return Json::object({{"availableMiB", number_json(available)}, {"admitted", Json::real(admitted_value)}});
}
[[nodiscard]] cppan::Result<double> defaultIncrementMiB(const cppan::Json& config) {
  if (config.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'memoryBudgetMiB')"));
  const double budget = to_number(get(config, "memoryBudgetMiB"));
  const double headroom = to_number(get(config, "headroomMiB"));
  const double agents = to_number(get(config, "maxActiveAgents"));
  const double value = std::floor((budget - headroom) / agents);
  return std::max(1.0, value);
}
}  // namespace resources
