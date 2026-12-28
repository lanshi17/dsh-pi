// Port of src.shared.contracts.services (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module services;
namespace services {
namespace {
[[nodiscard]] cppan::PortError type_error(std::string message) { return cppan::PortError{"TypeError", std::move(message)}; }
[[nodiscard]] cppan::Json opaque_undefined() { return cppan::Json::object({{"$opaque", cppan::Json::string("undefined")}}); }
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> getService(const cppan::Json& ctx, std::string_view name) {
  (void)ctx;
  (void)name;
  return opaque_undefined();
}
[[nodiscard]] cppan::Result<cppan::Json> whenService(const cppan::Json& ctx, std::string_view name,
                                                     const cppan::Json& callback) {
  (void)name;
  (void)callback;
  if (ctx.is_null()) return cppan::unexpected(type_error("Cannot read properties of null (reading 'inject')"));
  return cppan::unexpected(type_error("ctx.inject is not a function"));
}
}  // namespace services
