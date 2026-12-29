// Port of src.app.profile (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string>
#include <string_view>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module profile;
namespace profile {
[[nodiscard]] cppan::Result<cppan::Json> probeProfile(const cppan::Json& ctx) {
  (void)ctx;
  return cppan::Json::object({{"$opaque", cppan::Json::string("undefined")}});
}
}  // namespace profile
