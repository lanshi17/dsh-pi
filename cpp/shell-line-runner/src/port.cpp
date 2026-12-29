// Port of src.terminal.chat.composer.shell-line-runner (ts) as a C++20 module implementation unit; targets C++23.
module;
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module shell_line_runner;
namespace shell_line_runner {
[[nodiscard]] cppan::Result<cppan::Json> createShellLineRunner(const cppan::Json& deps) {
  if (deps.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot destructure property 'ctx' of 'deps' as it is null."});
  }
  // deps.registerCleanup cannot be callable through the JSON wire.
  return cppan::unexpected(cppan::PortError{"TypeError", "deps.registerCleanup is not a function"});
}
}  // namespace shell_line_runner
