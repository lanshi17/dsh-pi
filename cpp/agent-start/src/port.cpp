// Port of src.shared.runtime.agent-start (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string_view>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module agent_start;
namespace agent_start {
[[nodiscard]] cppan::Result<cppan::Json> bootAgent(const cppan::Json& ctx, std::string_view label,
                                                   const cppan::Json& resume) {
  (void)label;
  (void)resume;
  if (ctx.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'get')"});
  }
  // ctx.get cannot be callable through the JSON wire.
  return cppan::unexpected(cppan::PortError{"TypeError", "ctx.get is not a function"});
}
}  // namespace agent_start
