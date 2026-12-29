// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import persona;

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
  registry.add("loadBundledPersona", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (!args.empty()) bad_arity("loadBundledPersona", args.size(), 0, 0);
    return cppan::encode_result(persona::loadBundledPersona());
  });

  registry.add("resolvePersona", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("resolvePersona", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "resolvePersona", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "resolvePersona", 1);
    return cppan::encode_result(persona::resolvePersona(arg0, arg1));
  });

  registry.add("describePersonaSource", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("describePersonaSource", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "describePersonaSource", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "describePersonaSource", 1);
    return cppan::encode_result(persona::describePersonaSource(arg0, arg1));
  });

  registry.add("registerPromptSections", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("registerPromptSections", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "registerPromptSections", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "registerPromptSections", 1);
    return cppan::encode_result(persona::registerPromptSections(arg0, arg1));
  });

}
