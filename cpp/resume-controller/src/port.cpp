// Port of src.terminal.chat.session.resume (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module resume;
namespace resume {
namespace {
[[nodiscard]] cppan::Json opaque_function() { return cppan::Json::object({{"$opaque", cppan::Json::string("function")}}); }
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> createResumeController(const cppan::Json& deps) {
  if (deps.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot destructure property 'ctx' of 'deps' as it is null."});
  }
  cppan::Json::Object out;
  out.emplace_back("resumeById", opaque_function());
  out.emplace_back("showResume", opaque_function());
  return cppan::Json::object(std::move(out));
}
}  // namespace resume
