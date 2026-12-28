// Port of src.terminal.chat.commands.settings-command (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module settings_command;
namespace settings_command {
namespace {
[[nodiscard]] cppan::Json opaque_function() { return cppan::Json::object({{"$opaque", cppan::Json::string("function")}}); }
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> createSettingsCommands(const cppan::Json& deps) {
  if (deps.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot destructure property 'ctx' of 'deps' as it is null."});
  }
  cppan::Json::Object out;
  out.emplace_back("readTuiSettingsSnapshot", opaque_function());
  out.emplace_back("applyTuiSetting", opaque_function());
  out.emplace_back("hostSettingsEntries", opaque_function());
  out.emplace_back("runSettings", opaque_function());
  out.emplace_back("runActivity", opaque_function());
  return cppan::Json::object(std::move(out));
}
}  // namespace settings_command
