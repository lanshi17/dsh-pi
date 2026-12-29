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
void registerEvolutionFast(const cppan::Json& ctx, const cppan::Json& config,
                           const cppan::Json& logger) {
  (void)logger;
  if (config.is_null()) {
    throw cppan::PortError{"TypeError", "Cannot read properties of null (reading 'evolution')"};
  }
  const cppan::Json* evolution = config.is_object() ? config.find("evolution") : nullptr;
  if (!truthy(evolution)) return;
  if (ctx.is_null()) {
    throw cppan::PortError{"TypeError", "Cannot read properties of null (reading 'on')"};
  }
  throw cppan::PortError{"TypeError", "ctx.on is not a function"};
}
[[nodiscard]] cppan::Result<cppan::Json> registerEvolution(const cppan::Json& ctx, const cppan::Json& config,
                                                            const cppan::Json& logger) {
  try {
    registerEvolutionFast(ctx, config, logger);
    return opaque_undefined();
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace index
