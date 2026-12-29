// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import workspace_default;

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
  registry.add("userHomeDirectory", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("userHomeDirectory", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "userHomeDirectory", 0);
    return cppan::encode_result(workspace_default::userHomeDirectory(arg0));
  });

  registry.add("usesTmpWorkspace", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("usesTmpWorkspace", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "usesTmpWorkspace", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "usesTmpWorkspace", 1);
    return cppan::encode_result(workspace_default::usesTmpWorkspace(arg0, arg1));
  });

  registry.add("defaultSessionWorkspace", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("defaultSessionWorkspace", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "defaultSessionWorkspace", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "defaultSessionWorkspace", 1);
    return cppan::encode_result(workspace_default::defaultSessionWorkspace(arg0, arg1));
  });

  registry.add("prepareSessionWorkspace", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("prepareSessionWorkspace", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "prepareSessionWorkspace", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "prepareSessionWorkspace", 1);
    return cppan::encode_result(workspace_default::prepareSessionWorkspace(arg0, arg1));
  });

}
