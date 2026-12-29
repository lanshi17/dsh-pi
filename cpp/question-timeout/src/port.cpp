// Port of src.terminal.chat.session.question-timeout (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module question_timeout;
namespace question_timeout {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque_function() { return Json::object({{"$opaque", Json::string("function")}}); }
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> watchQuestionTimeout(const cppan::Json& options) {
  if (options.is_null()) {
    return cppan::unexpected(cppan::PortError{
        "TypeError", "Cannot destructure property 'service' of 'options' as it is null."});
  }
  Json::Object out;
  out.emplace_back("remainingSeconds", opaque_function());
  out.emplace_back("hold", opaque_function());
  out.emplace_back("dispose", opaque_function());
  return Json::object(std::move(out));
}
}  // namespace question_timeout
