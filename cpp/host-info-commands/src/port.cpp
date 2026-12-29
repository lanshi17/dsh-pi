// Port of src.terminal.chat.commands.host-info-commands (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module host_info_commands;
namespace host_info_commands {
namespace {
[[nodiscard]] cppan::Json opaque_function() { return cppan::Json::object({{"$opaque", cppan::Json::string("function")}}); }
}  // namespace
[[nodiscard]] HostInfoCommandsFast createHostInfoCommandsFast(const cppan::Json& deps) {
  if (deps.is_null()) throw cppan::PortError{"TypeError", "Cannot destructure property 'ctx' of 'deps' as it is null."};
  return HostInfoCommandsFast{true, true, true, true, true, true, true, true, true, true, true};
}
[[nodiscard]] cppan::Result<cppan::Json> createHostInfoCommands(const cppan::Json& deps) {
  try {
    const HostInfoCommandsFast values = createHostInfoCommandsFast(deps);
    cppan::Json::Object out;
    if (values.show_team) out.emplace_back("showTeam", opaque_function());
    if (values.show_balance) out.emplace_back("showBalance", opaque_function());
    if (values.show_mcp) out.emplace_back("showMcp", opaque_function());
    if (values.show_plugins) out.emplace_back("showPlugins", opaque_function());
    if (values.show_presets) out.emplace_back("showPresets", opaque_function());
    if (values.show_workspaces) out.emplace_back("showWorkspaces", opaque_function());
    if (values.read_sandbox) out.emplace_back("readSandbox", opaque_function());
    if (values.show_sandbox) out.emplace_back("showSandbox", opaque_function());
    if (values.show_dirs) out.emplace_back("showDirs", opaque_function());
    if (values.show_jobs) out.emplace_back("showJobs", opaque_function());
    if (values.show_trace) out.emplace_back("showTrace", opaque_function());
    return cppan::Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace host_info_commands
