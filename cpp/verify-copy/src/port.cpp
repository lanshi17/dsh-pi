// Port of scripts.verify-copy (js) as a C++20 module implementation unit; targets C++23.
module;
#include <cmath>
#include <cstdlib>
#include <limits>
#include <string>
#include <string_view>
#include <vector>
#include "cppan/wire.hpp"
#include "cppan/profile.hpp"
module verify_copy;

namespace verify_copy {
namespace {
using cppan::Json;
[[nodiscard]] cppan::PortError usage_error(std::string message) { return cppan::PortError{"UsageError", std::move(message)}; }
[[nodiscard]] std::string argument_text(const Json& value) {
  if (value.is_string()) return value.as_string();
  return cppan::dump(value);
}
[[nodiscard]] double number_from_string(const std::string& raw) {
  std::size_t start = 0, end = raw.size();
  auto ws = [](char ch) { return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\v' || ch == '\f'; };
  while (start < end && ws(raw[start])) ++start;
  while (end > start && ws(raw[end - 1])) --end;
  const std::string trimmed = raw.substr(start, end - start);
  if (trimmed.empty()) return 0.0;
  char* finish = nullptr;
  const double parsed = std::strtod(trimmed.c_str(), &finish);
  if (finish != nullptr && *finish == '\0') return parsed;
  return std::numeric_limits<double>::quiet_NaN();
}
}  // namespace

[[nodiscard]] cppan::Result<cppan::Json> parseOptions(const cppan::Json& argv, const cppan::Json& env) {
  if (!argv.is_array()) return cppan::unexpected(cppan::PortError{"TypeError", "argv is not iterable"});
  std::string mode = "startup";
  std::string entry = "dsh";
  if (env.is_object()) {
    const Json* configured = env.find("DSH_PI_DSH");
    if (configured != nullptr && configured->is_string()) entry = configured->as_string();
    else if (configured != nullptr && configured->is_number()) entry = std::to_string(static_cast<long long>(configured->as_number()));
    else if (configured != nullptr && configured->is_null()) entry = "dsh";
  } else if (env.is_null()) {
    return cppan::unexpected(cppan::PortError{"TypeError", "Cannot read properties of null (reading 'DSH_PI_DSH')"});
  } else {
    if (const char* configured = std::getenv("DSH_PI_DSH")) entry = configured;
  }
  std::string args = "--profile dsh-pi";
  Json home = Json::object({{"$opaque", Json::string("undefined")}});
  std::string ready = "dsh\\s+>";
  double wait_ms = 8000.0;
  double startup_ms = 120000.0;
  bool json = false;
  const auto& list = argv.as_array();
  for (std::size_t index = 0; index < list.size(); index += 1) {
    const std::string argument = argument_text(list[index]);
    const auto value = [&]() -> std::string {
      if (index + 1 >= list.size()) throw usage_error(argument + " needs a value");
      index += 1;
      return argument_text(list[index]);
    };
    try {
      if (argument == "--mode") { mode = value(); }
      else if (argument == "--entry") { entry = value(); }
      else if (argument == "--args") { args = value(); }
      else if (argument == "--home") { home = Json::string(value()); }
      else if (argument == "--ready") { ready = value(); }
      else if (argument == "--wait") { wait_ms = number_from_string(value()); }
      else if (argument == "--startup") { startup_ms = number_from_string(value()); }
      else if (argument == "--json") { json = true; }
      else if (argument == "-h" || argument == "--help") { throw usage_error("help"); }
      else { throw usage_error("unknown option " + cppan::dump(Json::string(argument))); }
    } catch (const cppan::PortError& error) {
      return cppan::unexpected(error);
    }
  }
  try {
    if (mode != "startup" && mode != "probe") throw usage_error("--mode is startup or probe");
    if (!std::isfinite(wait_ms) || wait_ms <= 0) throw usage_error("--wait needs a positive number");
    if (!std::isfinite(startup_ms) || startup_ms <= 0) throw usage_error("--startup needs a positive number");
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
  Json::Object options;
  options.emplace_back("mode", Json::string(mode));
  options.emplace_back("entry", Json::string(entry));
  options.emplace_back("args", Json::string(args));
  options.emplace_back("home", home);
  options.emplace_back("ready", Json::string(ready));
  options.emplace_back("waitMs", Json::real(wait_ms));
  options.emplace_back("startupMs", Json::real(startup_ms));
  options.emplace_back("json", Json::boolean(json));
  return Json::object(std::move(options));
}
}  // namespace verify_copy
