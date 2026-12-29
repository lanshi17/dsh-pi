// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import turn_view;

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
  registry.add("turnViewRange", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("turnViewRange", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "turnViewRange", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "turnViewRange", 1);
    return cppan::encode_result(turn_view::turnViewRange(arg0, arg1));
  });

  registry.add("withinTurnView", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("withinTurnView", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "withinTurnView", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "withinTurnView", 1);
    return cppan::encode_result(turn_view::withinTurnView(arg0, arg1));
  });

}
