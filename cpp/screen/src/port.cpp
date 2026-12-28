// Port of src.terminal.core.screen (ts) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <string>
#include <string_view>
#include <utility>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module screen;
namespace screen {
namespace {
using cppan::Json;
[[nodiscard]] const Json* get(const Json& value, const char* key) { return value.is_object() ? value.find(key) : nullptr; }
[[nodiscard]] bool detached_code(std::string_view code) {
  return code == "EIO" || code == "EBADF" || code == "ENOTTY" || code == "EPIPE" || code == "ERR_TTY_INIT_FAILED";
}
}  // namespace
[[nodiscard]] cppan::Result<bool> isDetachedTtyError(const cppan::Json& error) {
  if (!error.is_object()) {
    if (error.is_array()) return false;
    if (error.is_null()) return false;
    return false;
  }
  const Json* code = get(error, "code");
  if (code == nullptr || !code->is_string()) return false;
  return detached_code(code->as_string());
}
[[nodiscard]] cppan::Result<std::string> stripScrollbackClear(std::string_view data) {
  constexpr std::string_view clear = "\x1b[3J";
  if (data.find(clear) == std::string_view::npos) return std::string(data);
  std::string out;
  std::size_t start = 0;
  while (true) {
    const std::size_t found = data.find(clear, start);
    if (found == std::string_view::npos) {
      out.append(data.substr(start));
      break;
    }
    out.append(data.substr(start, found - start));
    start = found + clear.size();
  }
  return out;
}
}  // namespace screen
