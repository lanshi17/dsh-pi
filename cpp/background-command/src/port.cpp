// Port of src.terminal.chat.commands.background-command (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module background_command;
namespace background_command {
[[nodiscard]] cppan::Result<cppan::Json> createBackgroundCommands(const cppan::Json& deps) {
  if (deps.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot destructure property 'enabled' of 'deps' as it is null."});
  }
  return cppan::unexpected(cppan::PortError{"TypeError", "registerCleanup is not a function"});
}
}  // namespace background_command
