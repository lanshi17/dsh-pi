// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import config;

namespace {

template <typename... Args>
[[noreturn]] void bad_arity(const char* fn, std::size_t got, std::size_t lowest,
                            std::size_t highest) {
  std::string expected = std::to_string(lowest);
  if (highest != lowest) expected += " to " + std::to_string(highest);
  throw cppan::PortError{"TypeError", std::string(fn) + "() takes " + expected +
                                            " arguments (" + std::to_string(got) + " given)"};
}

}  // namespace

void cppan_register(cppan::Registry& registry) {
  registry.add("swarmConfigIssues", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("swarmConfigIssues", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "swarmConfigIssues", 0);
    return cppan::encode_result(config::swarmConfigIssues(arg0));
  });

  registry.add("assertSwarmConfig", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("assertSwarmConfig", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "assertSwarmConfig", 0);
    return cppan::encode_result(config::assertSwarmConfig(arg0));
  });

  registry.add("resolveConfig", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("resolveConfig", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "resolveConfig", 0);
    return cppan::encode_result(config::resolveConfig(arg0));
  });

}
