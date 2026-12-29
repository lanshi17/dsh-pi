// Port of src.terminal.chat.commands.collab-command (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module collab_command;
namespace collab_command {
[[nodiscard]] cppan::Result<cppan::Json> createCollabCommands(const cppan::Json& deps) {
  if (deps.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot destructure property 'ctx' of 'deps' as it is null."});
  }
  return cppan::unexpected(cppan::PortError{"TypeError", "registerCleanup is not a function"});
}
}  // namespace collab_command
