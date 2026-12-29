// Port of src.providers.keys.provider-key-rotation (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module provider_key_rotation;
namespace provider_key_rotation {
namespace {
[[nodiscard]] cppan::PortError type_error(std::string message) { return cppan::PortError{"TypeError", std::move(message)}; }
[[nodiscard]] bool auth_code(std::string_view code) {
  return code == "AUTH" || code == "INVALID_CREDENTIAL" || code == "ACCOUNT_SIGN_IN_REQUIRED" ||
         code == "ACCOUNT_TOKEN_INVALID" || code == "HTTP_401" || code == "HTTP_403";
}
}  // namespace
[[nodiscard]] cppan::Result<bool> isProviderKeyAuthFailure(const cppan::Json& failure) {
  if (failure.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'code')"));
  }
  if (!failure.is_object()) return false;
  const cppan::Json* code = failure.find("code");
  if (code != nullptr && code->is_string() && auth_code(code->as_string())) return true;
  const cppan::Json* status = failure.find("status");
  return status != nullptr && status->is_number() && (status->as_number() == 401.0 || status->as_number() == 403.0);
}
[[nodiscard]] cppan::Result<cppan::Json> registerProviderKeyRotation(const cppan::Json& ctx, const cppan::Json& logger) {
  (void)logger;
  if (ctx.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'on')"));
  }
  return cppan::unexpected(type_error("ctx.on is not a function"));
}
}  // namespace provider_key_rotation
