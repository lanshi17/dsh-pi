// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import tool_helpers;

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
  registry.add("createScopedCrudTool", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("createScopedCrudTool", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "createScopedCrudTool", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "createScopedCrudTool", 1);
    return cppan::encode_result(tool_helpers::createScopedCrudTool(arg0, arg1));
  });

  registry.add("registerOptionalTool", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("registerOptionalTool", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "registerOptionalTool", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "registerOptionalTool", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "registerOptionalTool", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "registerOptionalTool", 3);
    return cppan::encode_result(tool_helpers::registerOptionalTool(arg0, arg1, arg2, arg3));
  });

}
