// Port of src.providers.responses.client (ts) as a C++20 module implementation unit; targets C++23.
module;
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module client;
namespace client {
[[nodiscard]] cppan::Result<cppan::Json> registerResponses(const cppan::Json& ctx, const cppan::Json& config) {
  (void)config;
  if (ctx.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'inject')"});
  }
  // whenService falls back to ctx.inject when ctx.get has no service; JSON wire cannot carry either callable.
  return cppan::unexpected(cppan::PortError{"TypeError", "ctx.inject is not a function"});
}
}  // namespace client
