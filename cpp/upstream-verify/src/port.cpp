// Port of scripts.upstream.verify (js) as a C++20 module implementation unit; targets C++23.
module;
#include <cstddef>
#include <cmath>
#include <string>
#include <string_view>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module verify;

namespace verify {
namespace {
using cppan::Json;
[[nodiscard]] std::string value_text(const Json& value) {
  if (value.is_string()) return value.as_string();
  if (value.is_number()) {
    const double number = value.as_number();
    if (std::isfinite(number) && std::trunc(number) == number && std::fabs(number) < 1e21) {
      return std::to_string(static_cast<long long>(number));
    }
    return cppan::dump(value);
  }
  if (value.is_null()) return "null";
  if (value.is_bool()) return value.as_bool() ? "true" : "false";
  return "[object Object]";
}
[[nodiscard]] bool line_matches(const std::string& line, const std::string& suffix) {
  std::size_t start = 0, end = line.size();
  while (start < end && (line[start] == ' ' || line[start] == '\t' || line[start] == '\r')) ++start;
  return line.substr(start, end - start) == suffix;
}
}  // namespace

[[nodiscard]] cppan::Result<cppan::Json> completeSmoke(const cppan::Json& stdout, const cppan::Json& stderr, const cppan::Json& count) {
  const std::string output = value_text(stdout) + "\n" + value_text(stderr);
  bool pass = false, fail = false;
  std::size_t start = 0;
  while (start <= output.size()) {
    const std::size_t nl = output.find('\n', start);
    const std::string line = nl == std::string::npos ? output.substr(start) : output.substr(start, nl - start);
    if (line_matches(line, value_text(count) + " pass")) pass = true;
    if (line_matches(line, "0 fail")) fail = true;
    if (nl == std::string::npos) break;
    start = nl + 1;
  }
  return Json::boolean(pass && fail);
}
}  // namespace verify
