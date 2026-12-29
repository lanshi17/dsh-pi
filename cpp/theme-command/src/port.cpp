// Port of src.terminal.chat.commands.theme-command (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module theme_command;
namespace theme_command {
namespace {
[[nodiscard]] cppan::Json opaque_function() { return cppan::Json::object({{"$opaque", cppan::Json::string("function")}}); }
}  // namespace
[[nodiscard]] ThemeCommandsFast createThemeCommandsFast(const cppan::Json& deps) {
  if (deps.is_null()) throw cppan::PortError{"TypeError", "Cannot destructure property 'piPanelDeps' of 'deps' as it is null."};
  return ThemeCommandsFast{true, true};
}
[[nodiscard]] cppan::Result<cppan::Json> createThemeCommands(const cppan::Json& deps) {
  try {
    const ThemeCommandsFast values = createThemeCommandsFast(deps);
    cppan::Json::Object out;
    if (values.open_theme_picker) out.emplace_back("openThemePicker", opaque_function());
    if (values.run_theme) out.emplace_back("runTheme", opaque_function());
    return cppan::Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace theme_command
