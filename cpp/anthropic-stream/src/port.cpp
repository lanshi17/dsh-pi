// Port of src.providers.anthropic.stream (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module stream;
namespace stream {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError plain_error(std::string m) { return cppan::PortError{"Error", std::move(m)}; }
[[nodiscard]] cppan::PortError type_error(std::string m) { return cppan::PortError{"TypeError", std::move(m)}; }
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> providerError(const cppan::Json& raw, const cppan::Json& status, const cppan::Json& headers) {
  // Retry-after lookup happens before LlmError construction.
  if (!headers.is_null()) return cppan::unexpected(type_error("headers?.get is not a function"));
  bool empty_message = false;
  if (raw.is_object()) {
    const Json* envelope_error = raw.find("error");
    if (envelope_error != nullptr && envelope_error->is_object()) {
      const Json* message = envelope_error->find("message");
      if (message != nullptr && message->is_string() && message->as_string().empty()) empty_message = true;
    }
  }
  if (empty_message) return cppan::unexpected(plain_error("LlmError message must be a non-empty string"));
  bool valid_status = status.is_number() && std::isfinite(status.as_number()) &&
      std::trunc(status.as_number()) == status.as_number() &&
      status.as_number() >= 100.0 && status.as_number() <= 599.0;
  if (!valid_status) return cppan::unexpected(plain_error("LlmError status must be an integer from 100 through 599"));
  return Json::object({{"$opaque", Json::string("LlmError")}});
}
}  // namespace stream
