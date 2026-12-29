// Port of src.orchestration.timeline (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module timeline;
namespace timeline {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque_undefined() { return Json::object({{"$opaque", Json::string("undefined")}}); }
[[nodiscard]] bool is_plain_record(const Json& value) { return value.is_object(); }
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> timeline(const cppan::Json& agent) {
  if (agent.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'ctx')"});
  }
  const Json* ctx = agent.is_object() ? agent.find("ctx") : nullptr;
  if (ctx == nullptr) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of undefined (reading 'get')"});
  }
  if (ctx->is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'get')"});
  }
  // ctx.get cannot be a callable through the JSON wire.
  return cppan::unexpected(cppan::PortError{"TypeError", "agent.ctx.get is not a function"});
}
[[nodiscard]] cppan::Result<cppan::Json> completionDenial(const cppan::Json& work, const cppan::Json& args) {
  if (!is_plain_record(args)) return opaque_undefined();
  const Json* tasks = args.find("tasks");
  if (tasks == nullptr || !tasks->is_array()) return opaque_undefined();
  for (const Json& patch : tasks->as_array()) {
    if (!is_plain_record(patch)) continue;
    const Json* id = patch.find("id");
    if (id == nullptr || !id->is_string()) continue;
    if (work.is_null()) {
      return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'get')"});
    }
    // work.get cannot be a callable through the JSON wire.
    return cppan::unexpected(cppan::PortError{"TypeError", "work.get is not a function"});
  }
  return opaque_undefined();
}
[[nodiscard]] const cppan::Json* completionDenialFast(const cppan::Json& work, const cppan::Json& args) {
  if (!args.is_object()) return nullptr;
  static thread_local cppan::Json storage;
  const cppan::Result<cppan::Json> built = completionDenial(work, args);
  if (!built.has_value()) throw built.error();
  storage = *built;
  if (storage.is_object() && storage.as_object().size() == 1) {
    const cppan::Json* marker = storage.find("$opaque");
    if (marker != nullptr && marker->is_string() && marker->as_string() == "undefined") return nullptr;
  }
  return &storage;
}
}  // namespace timeline
