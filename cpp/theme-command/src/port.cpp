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
[[nodiscard]] cppan::Result<cppan::Json> createThemeCommands(const cppan::Json& deps) {
  if (deps.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot destructure property 'piPanelDeps' of 'deps' as it is null."});
  }
  cppan::Json::Object out;
  out.emplace_back("openThemePicker", opaque_function());
  out.emplace_back("runTheme", opaque_function());
  return cppan::Json::object(std::move(out));
}
}  // namespace theme_command
