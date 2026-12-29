// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import input;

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
  registry.add("mapAnthropicModel", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("mapAnthropicModel", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "mapAnthropicModel", 0);
    return cppan::encode_result(input::mapAnthropicModel(arg0));
  });

  registry.add("anthropicCapability", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("anthropicCapability", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "anthropicCapability", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "anthropicCapability", 1);
    return cppan::encode_result(input::anthropicCapability(arg0, arg1));
  });

  registry.add("anthropicWebMode", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("anthropicWebMode", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "anthropicWebMode", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "anthropicWebMode", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "anthropicWebMode", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "anthropicWebMode", 3);
    return cppan::encode_result(input::anthropicWebMode(arg0, arg1, arg2, arg3));
  });

  registry.add("anthropicToolUpdate", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("anthropicToolUpdate", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "anthropicToolUpdate", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "anthropicToolUpdate", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "anthropicToolUpdate", 2);
    return cppan::encode_result(input::anthropicToolUpdate(arg0, arg1, arg2));
  });

  registry.add("anthropicToolDeclarations", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("anthropicToolDeclarations", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "anthropicToolDeclarations", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "anthropicToolDeclarations", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "anthropicToolDeclarations", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "anthropicToolDeclarations", 3);
    return cppan::encode_result(input::anthropicToolDeclarations(arg0, arg1, arg2, arg3));
  });

}
