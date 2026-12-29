// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import collab;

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
  registry.add("stripTerminalControls", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("stripTerminalControls", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "stripTerminalControls", 0);
    return cppan::encode_result(collab::stripTerminalControls(arg0));
  });

  registry.add("setCollabEnabled", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("setCollabEnabled", args.size(), 1, 1);
    const auto arg0 = cppan::decode<bool>(args.at(0), "setCollabEnabled", 0);
    return cppan::encode_result(collab::setCollabEnabled(arg0));
  });

  registry.add("isCollabEnabled", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (!args.empty()) bad_arity("isCollabEnabled", args.size(), 0, 0);
    return cppan::encode_result(collab::isCollabEnabled());
  });

}
