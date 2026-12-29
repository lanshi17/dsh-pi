// Port of src.app.terminal-bridges (ts) as a C++20 module implementation unit; targets C++23.
module;
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module terminal_bridges;
namespace terminal_bridges {
[[nodiscard]] cppan::Result<cppan::Json> registerTerminalBridges(const cppan::Json& ctx) {
  if (ctx.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'on')"});
  }
  // ctx.on cannot be callable through the JSON wire.
  return cppan::unexpected(cppan::PortError{"TypeError", "ctx.on is not a function"});
}
}  // namespace terminal_bridges
