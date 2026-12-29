// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import provider_presets;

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
  registry.add("mergeProviderDirectory", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("mergeProviderDirectory", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "mergeProviderDirectory", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "mergeProviderDirectory", 1);
    return cppan::encode_result(provider_presets::mergeProviderDirectory(arg0, arg1));
  });

  registry.add("selectPresetModel", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("selectPresetModel", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "selectPresetModel", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "selectPresetModel", 1);
    return cppan::encode_result(provider_presets::selectPresetModel(arg0, arg1));
  });

  registry.add("searchProviderPresets", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("searchProviderPresets", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "searchProviderPresets", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "searchProviderPresets", 1);
    return cppan::encode_result(provider_presets::searchProviderPresets(arg0, arg1));
  });

}
