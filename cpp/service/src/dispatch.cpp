// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import service;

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
  registry.add("registryAssetName", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("registryAssetName", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "registryAssetName", 0);
    return cppan::encode_result(service::registryAssetName(arg0));
  });

  registry.add("nextPatchVersion", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("nextPatchVersion", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "nextPatchVersion", 0);
    return cppan::encode_result(service::nextPatchVersion(arg0));
  });

}
