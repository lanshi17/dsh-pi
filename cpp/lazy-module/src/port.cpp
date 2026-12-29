// Port of src.terminal.core.lazy (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module lazy;
namespace lazy {
[[nodiscard]] LazyModuleFast lazyModuleFast(const cppan::Json& load) {
  (void)load;
  return LazyModuleFast{true};
}
[[nodiscard]] cppan::Result<cppan::Json> lazyModule(const cppan::Json& load) {
  const LazyModuleFast result = lazyModuleFast(load);
  if (result.function) {
    return cppan::Json::object({{"$opaque", cppan::Json::string("function")}});
  }
  return cppan::Json::null();
}
}  // namespace lazy
