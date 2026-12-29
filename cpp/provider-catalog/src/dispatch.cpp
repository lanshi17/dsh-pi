// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import provider_catalog;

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
  registry.add("responsesDefaults", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("responsesDefaults", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "responsesDefaults", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "responsesDefaults", 1);
    return cppan::encode_result(provider_catalog::responsesDefaults(arg0, arg1));
  });

  registry.add("anthropicDefaults", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("anthropicDefaults", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "anthropicDefaults", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "anthropicDefaults", 1);
    return cppan::encode_result(provider_catalog::anthropicDefaults(arg0, arg1));
  });

  registry.add("providerDefaults", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("providerDefaults", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "providerDefaults", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "providerDefaults", 1);
    return cppan::encode_result(provider_catalog::providerDefaults(arg0, arg1));
  });

  registry.add("providerCatalogEntry", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("providerCatalogEntry", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "providerCatalogEntry", 0);
    return cppan::encode_result(provider_catalog::providerCatalogEntry(arg0));
  });

}
