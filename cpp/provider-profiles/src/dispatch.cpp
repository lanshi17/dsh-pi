// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import provider_profiles;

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
  registry.add("settingsValueAt", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("settingsValueAt", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "settingsValueAt", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "settingsValueAt", 1);
    return cppan::encode_result(provider_profiles::settingsValueAt(arg0, arg1));
  });

  registry.add("sameRoute", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("sameRoute", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "sameRoute", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "sameRoute", 1);
    return cppan::encode_result(provider_profiles::sameRoute(arg0, arg1));
  });

  registry.add("readProviderProfiles", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("readProviderProfiles", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "readProviderProfiles", 0);
    return cppan::encode_result(provider_profiles::readProviderProfiles(arg0));
  });

}
