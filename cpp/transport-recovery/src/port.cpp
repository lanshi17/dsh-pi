// Port of src.providers.transport-recovery (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <limits>
#include <string>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module transport_recovery;
namespace transport_recovery {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string message) { return cppan::PortError{"TypeError", std::move(message)}; }
[[nodiscard]] double js_round(double value) {
  if (!std::isfinite(value)) return value;
  return std::floor(value + 0.5);
}
[[nodiscard]] double numeric(const Json& value) {
  if (value.is_number()) return value.as_number();
  if (value.is_null()) return 0.0;
  if (value.is_bool()) return value.as_bool() ? 1.0 : 0.0;
  return std::numeric_limits<double>::quiet_NaN();
}
}  // namespace
[[nodiscard]] cppan::Result<double> recoveryDelayMs(double baseDelayMs, double attempt, const cppan::Json& random) {
  (void)baseDelayMs;
  (void)attempt;
  (void)random;
  return cppan::unexpected(type_error("random is not a function"));
}
[[nodiscard]] cppan::Result<double> queueWaitDelayMs(double baseDelayMs, double attempt,
                                                    const cppan::Json& providerRetryAfterMs,
                                                    const cppan::Json& random, const cppan::Json& maxDelayMs) {
  if (providerRetryAfterMs.is_number()) {
    const double value = providerRetryAfterMs.as_number();
    if (std::isfinite(value) && value > 0) {
      const double rounded = js_round(value);
      const double limit = numeric(maxDelayMs);
      if (std::isnan(limit)) return std::numeric_limits<double>::quiet_NaN();
      const double minimum = rounded < limit ? rounded : limit;
      return minimum > 1.0 ? minimum : 1.0;
    }
  }
  (void)baseDelayMs;
  (void)attempt;
  (void)random;
  return cppan::unexpected(type_error("random is not a function"));
}
[[nodiscard]] cppan::Result<cppan::Json> registerTransportRecovery(const cppan::Json& ctx, const cppan::Json& config,
                                                                 const cppan::Json& logger,
                                                                 const cppan::Json& internals) {
  (void)config;
  (void)logger;
  if (internals.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'random')"));
  }
  if (ctx.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'on')"));
  }
  return cppan::unexpected(type_error("ctx.on is not a function"));
}
}  // namespace transport_recovery
