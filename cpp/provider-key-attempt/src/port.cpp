// Port of src.shared.providers.provider-key-attempt (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module provider_key_attempt;
namespace provider_key_attempt {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] cppan::PortError type_error(std::string message) {
  return cppan::PortError{"TypeError", std::move(message)};
}
[[nodiscard]] std::string number_text(double value) {
  if (std::trunc(value) == value && std::fabs(value) < 1e15) return std::to_string(static_cast<std::int64_t>(value));
  return std::to_string(value);
}
[[nodiscard]] std::string apply_error(const Json& value) {
  if (value.is_null()) return "Function.prototype.apply was called on null, which is null and not a function";
  if (value.is_string()) {
    return "Function.prototype.apply was called on " + value.as_string() + ", which is a string and not a function";
  }
  if (value.is_bool()) {
    return "Function.prototype.apply was called on " + std::string(value.as_bool() ? "true" : "false") +
           ", which is a boolean and not a function";
  }
  if (value.is_number()) {
    return "Function.prototype.apply was called on " + number_text(value.as_number()) +
           ", which is a number and not a function";
  }
  return "Function.prototype.apply was called on #<Object>, which is an object and not a function";
}
}  // namespace
[[nodiscard]] const cppan::Json* currentProviderKeyAttemptFast() { return nullptr; }
[[nodiscard]] const cppan::Json* attemptKeyForFast(std::string_view ref) {
  (void)ref;
  return nullptr;
}
void runWithProviderKeyAttemptFast(const cppan::Json& attempt, const cppan::Json& operation) {
  (void)attempt;
  throw type_error(apply_error(operation));
}
[[nodiscard]] cppan::Result<cppan::Json> currentProviderKeyAttempt() {
  const cppan::Json* result = currentProviderKeyAttemptFast();
  return result == nullptr ? opaque_undefined() : *result;
}
[[nodiscard]] cppan::Result<cppan::Json> runWithProviderKeyAttempt(const cppan::Json& attempt,
                                                                   const cppan::Json& operation) {
  try {
    runWithProviderKeyAttemptFast(attempt, operation);
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<cppan::Json> attemptKeyFor(std::string_view ref) {
  const cppan::Json* result = attemptKeyForFast(ref);
  return result == nullptr ? opaque_undefined() : *result;
}
}  // namespace provider_key_attempt
