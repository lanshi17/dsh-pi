// Port of src.orchestration (ts) as a C++20 module implementation unit; targets C++23.
module;
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module index;
namespace index {
[[nodiscard]] cppan::Result<cppan::Json> registerOrchestration(const cppan::Json& ctx, const cppan::Json& config) {
  (void)config;
  if (ctx.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'inject')"});
  }
  // whenService falls back to ctx.inject when ctx.get has no service; JSON wire cannot carry either callable.
  return cppan::unexpected(cppan::PortError{"TypeError", "ctx.inject is not a function"});
}
}  // namespace index
