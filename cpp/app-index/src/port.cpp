// Port of src.app (ts) as a C++20 module implementation unit; targets C++23.
module;
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module index;
namespace index {
[[nodiscard]] cppan::Result<cppan::Json> apply(const cppan::Json& ctx, const cppan::Json& input) {
  if (input.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot read properties of null (reading 'anthropicSafetyCheck')"});
  }
  if (ctx.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'logger')"});
  }
  // ctx.on cannot be callable through the JSON wire, so plugin wiring stops at the first registration.
  return cppan::unexpected(cppan::PortError{"TypeError", "ctx.on is not a function"});
}
}  // namespace index
