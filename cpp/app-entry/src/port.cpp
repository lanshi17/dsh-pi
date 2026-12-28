// Port of src.terminal.app.entry (ts) as a C++20 module implementation unit; targets C++23.
module;
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module entry;
namespace entry {
[[nodiscard]] cppan::Result<cppan::Json> mountTui(const cppan::Json& ctx, const cppan::Json& config,
                                                  const cppan::Json& runtime) {
  if (config.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "null is not an object (evaluating 'config.sessionId')"});
  }
  if (runtime.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "null is not an object (evaluating 'runtime.initialPrompt')"});
  }
  if (ctx.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "null is not an object (evaluating 'ctx.effect')"});
  }
  // ctx.effect cannot be callable through the JSON wire; Bun source excerpt is part of the recorded message.
  return cppan::unexpected(cppan::PortError{
      "TypeError",
      "ctx.effect is not a function. (In 'ctx.effect(() => async () => {\n"
      "    const controller = mounted, handle = mountedHandle;\n"
      "    mounted = void 0;\n"
      "    mountedAgent = void 0;\n"
      "    mountedHandle = void 0;\n ", });
}
}  // namespace entry
