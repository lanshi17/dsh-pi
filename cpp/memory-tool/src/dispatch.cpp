// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import memory_tool;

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
  registry.add("createMemoryTool", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("createMemoryTool", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "createMemoryTool", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "createMemoryTool", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "createMemoryTool", 2);
    return cppan::encode_result(memory_tool::createMemoryTool(arg0, arg1, arg2));
  });

  registry.add("registerMemoryTool", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 5) bad_arity("registerMemoryTool", args.size(), 5, 5);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "registerMemoryTool", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "registerMemoryTool", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "registerMemoryTool", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "registerMemoryTool", 3);
    const auto arg4 = cppan::decode<cppan::Json>(args.at(4), "registerMemoryTool", 4);
    return cppan::encode_result(memory_tool::registerMemoryTool(arg0, arg1, arg2, arg3, arg4));
  });

}
