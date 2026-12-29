// Port of src.terminal.app.chat (ts) as a C++20 module implementation unit; targets C++23.
module;
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module chat;
namespace chat {
[[nodiscard]] cppan::Result<cppan::Json> createTuiChat(const cppan::Json& ctx, const cppan::Json& config,
                                                       const cppan::Json& runtime, const cppan::Json& targetSessionId) {
  (void)runtime;
  if (targetSessionId.is_null()) {
    if (config.is_null()) {
      return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'sessionId')"});
    }
  }
  if (ctx.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'agents')"});
  }
  const cppan::Json* agents = ctx.is_object() ? ctx.find("agents") : nullptr;
  if (agents == nullptr) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of undefined (reading 'get')"});
  }
  if (agents->is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'get')"});
  }
  // ctx.agents.get cannot be callable through the JSON wire.
  return cppan::unexpected(cppan::PortError{"TypeError", "ctx.agents.get is not a function"});
}
}  // namespace chat
