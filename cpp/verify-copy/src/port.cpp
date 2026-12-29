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
[[nodiscard]] double number_from_string(std::string_view raw) {
  std::size_t start = 0, end = raw.size();
  auto ws = [](char ch) { return ch == ' ' || ch == '\t' || ch == '\n' || ch == '\r' || ch == '\v' || ch == '\f'; };
  while (start < end && ws(raw[start])) ++start;
  while (end > start && ws(raw[end - 1])) --end;
  const std::string trimmed(raw.substr(start, end - start));
  if (trimmed.empty()) return 0.0;
  char* finish = nullptr;
  const double parsed = std::strtod(trimmed.c_str(), &finish);
  if (finish != nullptr && *finish == '\0') return parsed;
  return std::numeric_limits<double>::quiet_NaN();
}
}  // namespace

[[nodiscard]] OptionsFast parseOptionsFast(const cppan::Json& argv, const cppan::Json& env) {
  if (!argv.is_array()) throw cppan::PortError{"TypeError", "argv is not iterable"};
  static thread_local std::string number_buffer;
  std::string_view mode = "startup";
  std::string_view entry = "dsh";
  if (env.is_object()) {
    const Json* configured = env.find("DSH_PI_DSH");
    if (configured != nullptr && configured->is_string()) entry = configured->as_string();
    else if (configured != nullptr && configured->is_number()) {
      number_buffer = std::to_string(static_cast<long long>(configured->as_number()));
      entry = number_buffer;
    } else if (configured != nullptr && configured->is_null()) entry = "dsh";
  } else if (env.is_null()) {
    throw cppan::PortError{"TypeError", "Cannot read properties of null (reading 'DSH_PI_DSH')"};
  } else if (const char* configured = std::getenv("DSH_PI_DSH"); configured != nullptr) {
    entry = configured;
  }
  static thread_local std::string dumped;
  const auto argument_view = [&](const Json& value) -> std::string_view {
    if (value.is_string()) return value.as_string();
    dumped = cppan::dump(value);
    return dumped;
  };
  std::string_view args = "--profile dsh-pi";
  bool home_defined = false;
  std::string_view home;
  std::string_view ready = "dsh\\s+>";
  double wait_ms = 8000.0;
  double startup_ms = 120000.0;
  bool json = false;
  const auto& list = argv.as_array();
  for (std::size_t index = 0; index < list.size(); index += 1) {
    const std::string_view argument = argument_view(list[index]);
    const auto value = [&]() -> std::string_view {
      if (index + 1 >= list.size()) {
        throw usage_error(std::string(argument) + " needs a value");
      }
      index += 1;
      return argument_view(list[index]);
    };
    if (argument == "--mode") mode = value();
    else if (argument == "--entry") entry = value();
    else if (argument == "--args") args = value();
    else if (argument == "--home") { home = value(); home_defined = true; }
    else if (argument == "--ready") ready = value();
    else if (argument == "--wait") wait_ms = number_from_string(value());
    else if (argument == "--startup") startup_ms = number_from_string(value());
    else if (argument == "--json") json = true;
    else if (argument == "-h" || argument == "--help") throw usage_error("help");
    else throw usage_error("unknown option " + cppan::dump(Json::string(std::string(argument))));
  }
  if (mode != "startup" && mode != "probe") throw usage_error("--mode is startup or probe");
  if (!std::isfinite(wait_ms) || wait_ms <= 0) throw usage_error("--wait needs a positive number");
  if (!std::isfinite(startup_ms) || startup_ms <= 0) throw usage_error("--startup needs a positive number");
  return OptionsFast{mode, entry, args, home_defined, home, ready, wait_ms, startup_ms, json};
}
[[nodiscard]] cppan::Result<cppan::Json> parseOptions(const cppan::Json& argv, const cppan::Json& env) {
  try {
    const OptionsFast options = parseOptionsFast(argv, env);
    Json::Object out;
    out.emplace_back("mode", Json::string(std::string(options.mode)));
    out.emplace_back("entry", Json::string(std::string(options.entry)));
    out.emplace_back("args", Json::string(std::string(options.args)));
    out.emplace_back("home", options.home_defined ? Json::string(std::string(options.home))
                                                   : Json::object({{"$opaque", Json::string("undefined")}}));
    out.emplace_back("ready", Json::string(std::string(options.ready)));
    out.emplace_back("waitMs", Json::real(options.waitMs));
    out.emplace_back("startupMs", Json::real(options.startupMs));
    out.emplace_back("json", Json::boolean(options.json));
    return Json::object(std::move(out));
  } catch (const cppan::PortError& error) {
    return cppan::unexpected(error);
  }
}
}  // namespace verify_copy
