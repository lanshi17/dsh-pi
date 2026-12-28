// Port of src.providers.models.auxiliary-model (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string>
#include <string_view>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module auxiliary_model;
namespace auxiliary_model {
[[nodiscard]] cppan::Result<cppan::Json> readAuxiliaryModels(const cppan::Json& ctx) {
  (void)ctx;
  return cppan::Json::object({{"$opaque", cppan::Json::string("undefined")}});
}
}  // namespace auxiliary_model
