// Port of src.storage.credentials.shell-secrets (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module shell_secrets;
namespace shell_secrets {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError type_error(std::string message) { return cppan::PortError{"TypeError", std::move(message)}; }
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] Json js_numbers(Json value) {
  if (value.is_integer()) return Json::real(static_cast<double>(value.as_int()));
  if (value.is_array()) { Json::Array items; for (const Json& item : value.as_array()) items.push_back(js_numbers(item)); return Json::array(std::move(items)); }
  if (value.is_object()) { Json::Object fields; for (const auto& [name, item] : value.as_object()) fields.emplace_back(name, js_numbers(item)); return Json::object(std::move(fields)); }
  return value;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> withSessionSecretEnvironment(const cppan::Json& request) {
  if (request.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'dshEnv')"));
  }
  return js_numbers(request);
}
[[nodiscard]] cppan::Result<cppan::Json> registerShellSessionSecrets(const cppan::Json& ctx, const cppan::Json& logger) {
  (void)ctx;
  if (logger.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'warn')"));
  }
  if (logger.is_object()) {
    const Json* warn = logger.find("warn");
    if (warn != nullptr && !warn->is_null()) {
      return cppan::unexpected(type_error("logger.warn is not a function"));
    }
  }
  return opaque_undefined();
}
}  // namespace shell_secrets
