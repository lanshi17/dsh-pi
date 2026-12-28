// Port of src.terminal.chat.settings.settings-center (ts) as a C++20 module implementation unit; targets C++23.
module;
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module settings_center;
namespace settings_center {
[[nodiscard]] cppan::Result<cppan::Json> openSettingsCenter(const cppan::Json& deps, const cppan::Json& initial) {
  (void)initial;
  if (deps.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'panel')"});
  }
  const cppan::Json* panel = deps.is_object() ? deps.find("panel") : nullptr;
  if (panel == nullptr) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot read properties of undefined (reading 'isDisposed')"});
  }
  if (panel->is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot read properties of null (reading 'isDisposed')"});
  }
  // panelDeps.isDisposed cannot be callable through the JSON wire.
  return cppan::unexpected(cppan::PortError{"TypeError", "panelDeps.isDisposed is not a function"});
}
}  // namespace settings_center
