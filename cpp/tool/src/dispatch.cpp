// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import tool;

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
  registry.add("routeFromAgent", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("routeFromAgent", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "routeFromAgent", 0);
    return cppan::encode_result(tool::routeFromAgent(arg0));
  });

  registry.add("createEvolutionTool", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("createEvolutionTool", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "createEvolutionTool", 0);
    return cppan::encode_result(tool::createEvolutionTool(arg0));
  });

  registry.add("registerEvolutionTool", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("registerEvolutionTool", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "registerEvolutionTool", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "registerEvolutionTool", 1);
    return cppan::encode_result(tool::registerEvolutionTool(arg0, arg1));
  });

}
