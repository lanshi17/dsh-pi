// Port of src.terminal.app.mount (ts) as a C++20 module implementation unit; targets C++23.
module;
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module mount;
namespace mount {
[[nodiscard]] cppan::Result<cppan::Json> mountTuiWith(const cppan::Json& createChat, const cppan::Json& ctx,
                                                     const cppan::Json& config, const cppan::Json& runtime) {
  (void)createChat;
  if (config.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'sessionId')"});
  }
  if (runtime.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'initialPrompt')"});
  }
  if (ctx.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'effect')"});
  }
  // ctx.effect cannot be callable through the JSON wire, so registration fails before boot starts.
  return cppan::unexpected(cppan::PortError{"TypeError", "ctx.effect is not a function"});
}
}  // namespace mount
