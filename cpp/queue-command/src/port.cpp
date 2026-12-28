// Port of src.terminal.chat.commands.queue-command (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module queue_command;
namespace queue_command {
[[nodiscard]] cppan::Result<cppan::Json> createQueueCommands(const cppan::Json& deps) {
  if (deps.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot destructure property 'agent' of 'deps' as it is null."});
  }
  return cppan::Json::object({{"$opaque", cppan::Json::string("function")}});
}
}  // namespace queue_command
