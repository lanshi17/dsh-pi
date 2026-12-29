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
[[nodiscard]] bool completeSmokeFast(const cppan::Json& stdout, const cppan::Json& stderr,
                                      const cppan::Json& count) {
  if (!stdout.is_string() || !stderr.is_string()) {
    const cppan::Result<cppan::Json> built = completeSmoke(stdout, stderr, count);
    if (!built.has_value()) throw built.error();
    return built->is_bool() && built->as_bool();
  }
  std::string count_text;
  if (count.is_string()) count_text = count.as_string();
  else if (count.is_number() && std::isfinite(count.as_number()) && std::trunc(count.as_number()) == count.as_number() &&
           std::fabs(count.as_number()) < 1e21) {
    count_text = std::to_string(static_cast<long long>(count.as_number()));
  } else {
    const cppan::Result<cppan::Json> built = completeSmoke(stdout, stderr, count);
    if (!built.has_value()) throw built.error();
    return built->is_bool() && built->as_bool();
  }
  const std::string pass_suffix = count_text + " pass";
  bool pass = false, fail = false;
  const auto scan = [&](std::string_view text) {
    std::size_t start = 0;
    for (;;) {
      const std::size_t newline = text.find('\n', start);
      std::string_view line = newline == std::string_view::npos ? text.substr(start) : text.substr(start, newline - start);
      std::size_t begin = 0;
      while (begin < line.size() && (line[begin] == ' ' || line[begin] == '\t' || line[begin] == '\r')) ++begin;
      line = line.substr(begin);
      if (line == pass_suffix) pass = true;
      if (line == "0 fail") fail = true;
      if (newline == std::string_view::npos) break;
      start = newline + 1;
    }
  };
  scan(stdout.as_string());
  scan(stderr.as_string());
  return pass && fail;
}
}  // namespace verify
