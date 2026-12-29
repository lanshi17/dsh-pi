// Port of src.session.session-workspace (ts) as a C++20 module implementation unit; targets C++23.
module;
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module session_workspace;
namespace session_workspace {
[[nodiscard]] cppan::Result<cppan::Json> apply(const cppan::Json& ctx) {
  if (ctx.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'get')"});
  }
  // ctx.get cannot be callable through the JSON wire.
  return cppan::unexpected(cppan::PortError{"TypeError", "ctx.get is not a function"});
}
}  // namespace session_workspace
