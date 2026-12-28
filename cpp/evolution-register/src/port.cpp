// Port of src.evolution (ts) as a C++20 module implementation unit; targets C++23.
module;
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module index;
namespace index {
namespace {
[[nodiscard]] cppan::Json opaque_undefined() { return cppan::Json::object({{"$opaque", cppan::Json::string("undefined")}}); }
[[nodiscard]] bool truthy(const cppan::Json* value) {
  if (value == nullptr || value->is_null()) return false;
  if (value->is_bool()) return value->as_bool();
  if (value->is_number()) return value->as_number() != 0.0;
  if (value->is_string()) return !value->as_string().empty();
  return true;
}
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> registerEvolution(const cppan::Json& ctx, const cppan::Json& config,
                                                            const cppan::Json& logger) {
  (void)logger;
  if (config.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot read properties of null (reading 'evolution')"});
  }
  const cppan::Json* evolution = config.is_object() ? config.find("evolution") : nullptr;
  if (!truthy(evolution)) return opaque_undefined();
  if (ctx.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'on')"});
  }
  // ctx.on cannot be callable through the JSON wire.
  return cppan::unexpected(cppan::PortError{"TypeError", "ctx.on is not a function"});
}
}  // namespace index
