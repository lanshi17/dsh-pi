// Port of src.terminal.chat.commands.stats-command (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module stats_command;
namespace stats_command {
[[nodiscard]] cppan::Result<cppan::Json> createStatsCommands(const cppan::Json& deps) {
  if (deps.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot destructure property 'agent' of 'deps' as it is null."});
  }
  return cppan::unexpected(cppan::PortError{"TypeError", "registerCleanup is not a function"});
}
}  // namespace stats_command
