// Port of src.terminal.chat.commands.provider-command (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module provider_command;
namespace provider_command {
namespace {
[[nodiscard]] cppan::Json opaque_function() { return cppan::Json::object({{"$opaque", cppan::Json::string("function")}}); }
}  // namespace
[[nodiscard]] ProviderCommandsFast createProviderCommandsFast(const cppan::Json& deps) {
  if (deps.is_null()) throw cppan::PortError{"TypeError", "Cannot destructure property 'ctx' of 'deps' as it is null."};
  return ProviderCommandsFast{true, true, true, true, true, true, true};
}
[[nodiscard]] cppan::Result<cppan::Json> createProviderCommands(const cppan::Json& deps) {
  try {
    const ProviderCommandsFast values = createProviderCommandsFast(deps);
    cppan::Json::Object out;
    if (values.run_provider) out.emplace_back("runProvider", opaque_function());
    if (values.show_providers) out.emplace_back("showProviders", opaque_function());
    if (values.open_provider_picker) out.emplace_back("openProviderPicker", opaque_function());
    if (values.edit_provider) out.emplace_back("editProvider", opaque_function());
    if (values.open_provider_key_prompt) out.emplace_back("openProviderKeyPrompt", opaque_function());
    if (values.preset_for_route) out.emplace_back("presetForRoute", opaque_function());
    if (values.configured_provider_presets) out.emplace_back("configuredProviderPresets", opaque_function());
    return cppan::Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace provider_command
