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
[[nodiscard]] cppan::Result<cppan::Json> createHostInfoCommands(const cppan::Json& deps) {
  if (deps.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot destructure property 'ctx' of 'deps' as it is null."});
  }
  cppan::Json::Object out;
  out.emplace_back("showTeam", opaque_function());
  out.emplace_back("showBalance", opaque_function());
  out.emplace_back("showMcp", opaque_function());
  out.emplace_back("showPlugins", opaque_function());
  out.emplace_back("showPresets", opaque_function());
  out.emplace_back("showWorkspaces", opaque_function());
  out.emplace_back("readSandbox", opaque_function());
  out.emplace_back("showSandbox", opaque_function());
  out.emplace_back("showDirs", opaque_function());
  out.emplace_back("showJobs", opaque_function());
  out.emplace_back("showTrace", opaque_function());
  return cppan::Json::object(std::move(out));
}
}  // namespace host_info_commands
