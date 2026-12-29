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
[[nodiscard]] SettingsCommandsFast createSettingsCommandsFast(const cppan::Json& deps) {
  if (deps.is_null()) throw cppan::PortError{"TypeError", "Cannot destructure property 'ctx' of 'deps' as it is null."};
  return SettingsCommandsFast{true, true, true, true, true};
}
[[nodiscard]] cppan::Result<cppan::Json> createSettingsCommands(const cppan::Json& deps) {
  try {
    const SettingsCommandsFast values = createSettingsCommandsFast(deps);
    cppan::Json::Object out;
    if (values.read_tui_settings_snapshot) out.emplace_back("readTuiSettingsSnapshot", opaque_function());
    if (values.apply_tui_setting) out.emplace_back("applyTuiSetting", opaque_function());
    if (values.host_settings_entries) out.emplace_back("hostSettingsEntries", opaque_function());
    if (values.run_settings) out.emplace_back("runSettings", opaque_function());
    if (values.run_activity) out.emplace_back("runActivity", opaque_function());
    return cppan::Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace settings_command
