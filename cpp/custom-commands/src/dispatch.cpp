// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import custom_commands;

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
  registry.add("commandRoots", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("commandRoots", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "commandRoots", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "commandRoots", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "commandRoots", 2);
    return cppan::encode_result(custom_commands::commandRoots(arg0, arg1, arg2));
  });

  registry.add("loadPromptCommandsDetailed", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("loadPromptCommandsDetailed", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "loadPromptCommandsDetailed", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "loadPromptCommandsDetailed", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "loadPromptCommandsDetailed", 2);
    return cppan::encode_result(custom_commands::loadPromptCommandsDetailed(arg0, arg1, arg2));
  });

  registry.add("loadPromptCommands", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("loadPromptCommands", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "loadPromptCommands", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "loadPromptCommands", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "loadPromptCommands", 2);
    return cppan::encode_result(custom_commands::loadPromptCommands(arg0, arg1, arg2));
  });

  registry.add("readCommandFile", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("readCommandFile", args.size(), 4, 4);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "readCommandFile", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "readCommandFile", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "readCommandFile", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "readCommandFile", 3);
    return cppan::encode_result(custom_commands::readCommandFile(arg0, arg1, arg2, arg3));
  });

  registry.add("expandCommandBody", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("expandCommandBody", args.size(), 3, 3);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "expandCommandBody", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "expandCommandBody", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "expandCommandBody", 2);
    return cppan::encode_result(custom_commands::expandCommandBody(arg0, arg1, arg2));
  });

}
