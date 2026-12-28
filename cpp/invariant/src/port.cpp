// Port of src.terminal.app.invariant (ts) as a C++20 module implementation unit; targets C++23.
module;
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module invariant;
namespace invariant {
[[nodiscard]] cppan::Result<cppan::Json> apply(const cppan::Json& ctx) {
  if (ctx.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'invariants')"});
  }
  const cppan::Json* invariants = ctx.is_object() ? ctx.find("invariants") : nullptr;
  if (invariants == nullptr) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of undefined (reading 'register')"});
  }
  if (invariants->is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'register')"});
  }
  // ctx.invariants.register cannot be callable through the JSON wire.
  return cppan::unexpected(cppan::PortError{"TypeError", "ctx.invariants.register is not a function"});
}
}  // namespace invariant
