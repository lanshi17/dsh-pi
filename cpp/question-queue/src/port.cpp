// Port of src.terminal.chat.session.questions (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module questions;
namespace questions {
[[nodiscard]] cppan::Result<cppan::Json> createQuestionQueue(const cppan::Json& deps) {
  if (deps.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot destructure property 'ctx' of 'deps' as it is null."});
  }
  const cppan::Json* ctx = deps.is_object() ? deps.find("ctx") : nullptr;
  if (ctx == nullptr) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot read properties of undefined (reading 'on')"});
  }
  if (ctx->is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot read properties of null (reading 'on')"});
  }
  // ctx.on cannot be callable through the JSON wire.
  return cppan::unexpected(cppan::PortError{"TypeError", "ctx.on is not a function"});
}
}  // namespace questions
