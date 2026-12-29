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
[[nodiscard]] MemoryAdmissionFast memoryAdmissionFast(const cppan::Json& input) {
  if (input.is_null()) throw type_error("Cannot read properties of null (reading 'budgetMiB')");
  double budget = std::numeric_limits<double>::quiet_NaN();
  double observed = std::numeric_limits<double>::quiet_NaN();
  double reserved = std::numeric_limits<double>::quiet_NaN();
  double headroom = std::numeric_limits<double>::quiet_NaN();
  double estimate = std::numeric_limits<double>::quiet_NaN();
  if (input.is_object()) {
    for (const auto& [name, value] : input.as_object()) {
      if (name.empty()) continue;
      switch (name.front()) {
        case 'b': if (name == "budgetMiB") budget = to_number(&value); break;
        case 'o': if (name == "observedMiB") observed = to_number(&value); break;
        case 'r': if (name == "reservedNotObservedMiB") reserved = to_number(&value); break;
        case 'h': if (name == "headroomMiB") headroom = to_number(&value); break;
        case 'e': if (name == "estimatedIncrementMiB") estimate = to_number(&value); break;
        default: break;
      }
    }
  }
  double available = budget - observed - reserved - headroom;
  if (std::isnan(available)) available = std::numeric_limits<double>::quiet_NaN();
  else available = std::max(0.0, available);
  if (!std::isfinite(estimate) || estimate <= 0.0) {
    return {available, std::isnan(available), 0.0, "unknown-estimate"};
  }
  const double admitted_value = std::floor(available / estimate);
  if (std::isnan(admitted_value) || !(admitted_value > 0.0)) {
    return {available, std::isnan(available), 0.0, "insufficient-memory"};
  }
  return {available, std::isnan(available), admitted_value, nullptr};
}
[[nodiscard]] double defaultIncrementMiBFast(const cppan::Json& config) {
  if (config.is_null()) throw type_error("Cannot read properties of null (reading 'memoryBudgetMiB')");
  double budget = std::numeric_limits<double>::quiet_NaN();
  double headroom = std::numeric_limits<double>::quiet_NaN();
  double agents = std::numeric_limits<double>::quiet_NaN();
  if (config.is_object()) {
    for (const auto& [name, value] : config.as_object()) {
      if (name.empty()) continue;
      if (name.front() == 'h') { if (name == "headroomMiB") headroom = to_number(&value); }
      else if (name.front() == 'm') {
        if (name == "memoryBudgetMiB") budget = to_number(&value);
        else if (name == "maxActiveAgents") agents = to_number(&value);
      }
    }
  }
  const double value = std::floor((budget - headroom) / agents);
  return std::max(1.0, value);
}
[[nodiscard]] cppan::Result<cppan::Json> memoryAdmission(const cppan::Json& input) {
  try {
    const MemoryAdmissionFast result = memoryAdmissionFast(input);
    Json::Object out;
    out.emplace_back("availableMiB", number_json(result.available));
    out.emplace_back("admitted", Json::real(result.admitted));
    if (result.reason != nullptr) out.emplace_back("reason", Json::string(result.reason));
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
[[nodiscard]] cppan::Result<double> defaultIncrementMiB(const cppan::Json& config) {
  try {
    return defaultIncrementMiBFast(config);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace resources
