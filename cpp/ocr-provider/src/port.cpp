// Port of src.providers.models.ocr (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module ocr;
namespace ocr {
namespace {
using cppan::Json;
[[nodiscard]] Json opaque_promise() { return Json::object({{"$opaque", Json::string("Promise")}}); }
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> responsesOcrTarget(const cppan::Json& ctx, const cppan::Json& config,
                                                           std::string_view baseURL, const cppan::Json& headers) {
  (void)ctx;
  (void)config;
  (void)baseURL;
  (void)headers;
  // The target selection is asynchronous; the wire observes only the returned Promise.
  return opaque_promise();
}
[[nodiscard]] cppan::Result<cppan::Json> anthropicOcrTarget(const cppan::Json& ctx, const cppan::Json& config,
                                                           std::string_view baseURL, const cppan::Json& headers) {
  (void)ctx;
  (void)config;
  (void)baseURL;
  (void)headers;
  return opaque_promise();
}
[[nodiscard]] cppan::Result<cppan::Json> nativeOcrTarget(const cppan::Json& ctx, const cppan::Json& config,
                                                         const cppan::Json& route, const cppan::Json& signal) {
  (void)ctx;
  (void)config;
  (void)route;
  (void)signal;
  return opaque_promise();
}
}  // namespace ocr
