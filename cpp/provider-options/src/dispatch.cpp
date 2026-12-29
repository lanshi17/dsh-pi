// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import provider_options;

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
  registry.add("mineruEffectiveEndpoint", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("mineruEffectiveEndpoint", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "mineruEffectiveEndpoint", 0);
    return cppan::encode_result(provider_options::mineruEffectiveEndpoint(arg0));
  });

  registry.add("mineruKeyRef", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("mineruKeyRef", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "mineruKeyRef", 0);
    return cppan::encode_result(provider_options::mineruKeyRef(arg0));
  });

  registry.add("mineruConfigured", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("mineruConfigured", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "mineruConfigured", 0);
    return cppan::encode_result(provider_options::mineruConfigured(arg0));
  });

  registry.add("paddleEffectiveEndpoint", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("paddleEffectiveEndpoint", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "paddleEffectiveEndpoint", 0);
    return cppan::encode_result(provider_options::paddleEffectiveEndpoint(arg0));
  });

  registry.add("paddleKeyRef", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("paddleKeyRef", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "paddleKeyRef", 0);
    return cppan::encode_result(provider_options::paddleKeyRef(arg0));
  });

  registry.add("paddleConfigured", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("paddleConfigured", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "paddleConfigured", 0);
    return cppan::encode_result(provider_options::paddleConfigured(arg0));
  });

  registry.add("isValidOcrEndpoint", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isValidOcrEndpoint", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "isValidOcrEndpoint", 0);
    return cppan::encode_result(provider_options::isValidOcrEndpoint(arg0));
  });

  registry.add("routeOf", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("routeOf", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "routeOf", 0);
    return cppan::encode_result(provider_options::routeOf(arg0));
  });

  registry.add("parseAuxiliarySelection", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseAuxiliarySelection", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "parseAuxiliarySelection", 0);
    return cppan::encode_result(provider_options::parseAuxiliarySelection(arg0));
  });

  registry.add("describeAuxiliarySelection", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("describeAuxiliarySelection", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "describeAuxiliarySelection", 0);
    return cppan::encode_result(provider_options::describeAuxiliarySelection(arg0));
  });

}
