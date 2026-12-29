// Port of src.terminal.app.submission (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module submission;
namespace submission {
[[nodiscard]] cppan::Result<cppan::Json> createSubmissionHandler(const cppan::Json& deps) {
  if (deps.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot destructure property 'ctx' of 'deps' as it is null."});
  }
  return cppan::Json::object({{"$opaque", cppan::Json::string("function")}});
}
}  // namespace submission
