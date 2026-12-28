// Port of src.terminal.core.lazy (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module lazy;
namespace lazy {
[[nodiscard]] cppan::Result<cppan::Json> lazyModule(const cppan::Json& load) {
  (void)load;
  return cppan::Json::object({{"$opaque", cppan::Json::string("function")}});
}
}  // namespace lazy
