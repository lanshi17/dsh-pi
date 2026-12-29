// Port of src.terminal.chat.commands.host-commands (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module host_commands;
namespace host_commands {
namespace {
[[nodiscard]] cppan::Json opaque_function() { return cppan::Json::object({{"$opaque", cppan::Json::string("function")}}); }
}  // namespace
[[nodiscard]] HostCommandsFast createHostCommandsFast(const cppan::Json& deps) {
  if (deps.is_null()) throw cppan::PortError{"TypeError", "Cannot destructure property 'ctx' of 'deps' as it is null."};
  return HostCommandsFast{true, true, true};
}
[[nodiscard]] cppan::Result<cppan::Json> createHostCommands(const cppan::Json& deps) {
  try {
    const HostCommandsFast values = createHostCommandsFast(deps);
    cppan::Json::Object out;
    if (values.run_hooks) out.emplace_back("runHooks", opaque_function());
    if (values.run_custom_tools) out.emplace_back("runCustomTools", opaque_function());
    if (values.run_security) out.emplace_back("runSecurity", opaque_function());
    return cppan::Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace host_commands
