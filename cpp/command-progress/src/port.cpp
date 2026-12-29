// Port of src.commands.command-progress (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module command_progress;
namespace command_progress {
namespace {
[[nodiscard]] cppan::PortError type_error(std::string message) { return cppan::PortError{"TypeError", std::move(message)}; }
[[nodiscard]] cppan::Json opaque_undefined() { return cppan::Json::object({{"$opaque", cppan::Json::string("undefined")}}); }
}  // namespace
[[nodiscard]] cppan::Result<cppan::Json> reportCommandProgress(const cppan::Json& signal, std::string_view key,
                                                               std::string_view text) {
  (void)key;
  (void)text;
  if (signal.is_null()) {
    return cppan::unexpected(type_error("Cannot read properties of null (reading 'aborted')"));
  }
  return opaque_undefined();
}
void reportCommandProgressFast(const cppan::Json& signal, std::string_view key, std::string_view text) {
  (void)key;
  (void)text;
  if (signal.is_null()) throw type_error("Cannot read properties of null (reading 'aborted')");
}
}  // namespace command_progress
