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
[[nodiscard]] cppan::Result<cppan::Json> createProviderCommands(const cppan::Json& deps) {
  if (deps.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot destructure property 'ctx' of 'deps' as it is null."});
  }
  cppan::Json::Object out;
  out.emplace_back("runProvider", opaque_function());
  out.emplace_back("showProviders", opaque_function());
  out.emplace_back("openProviderPicker", opaque_function());
  out.emplace_back("editProvider", opaque_function());
  out.emplace_back("openProviderKeyPrompt", opaque_function());
  out.emplace_back("presetForRoute", opaque_function());
  out.emplace_back("configuredProviderPresets", opaque_function());
  return cppan::Json::object(std::move(out));
}
}  // namespace provider_command
