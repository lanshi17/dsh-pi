// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import lsp_tool;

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
  registry.add("createLspTool", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("createLspTool", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "createLspTool", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "createLspTool", 1);
    return cppan::encode_result(lsp_tool::createLspTool(arg0, arg1));
  });

  registry.add("registerLspTool", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("registerLspTool", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "registerLspTool", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "registerLspTool", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "registerLspTool", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "registerLspTool", 3);
    return cppan::encode_result(lsp_tool::registerLspTool(arg0, arg1, arg2, arg3));
  });

}
