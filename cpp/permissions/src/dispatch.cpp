// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import permissions;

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
  registry.add("permissionPresetChoices", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("permissionPresetChoices", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "permissionPresetChoices", 0);
    return cppan::encode_result(permissions::permissionPresetChoices(arg0));
  });

  registry.add("nextPermissionPreset", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("nextPermissionPreset", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "nextPermissionPreset", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "nextPermissionPreset", 1);
    return cppan::encode_result(permissions::nextPermissionPreset(arg0, arg1));
  });

  registry.add("currentPermissionPreset", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("currentPermissionPreset", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "currentPermissionPreset", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "currentPermissionPreset", 1);
    return cppan::encode_result(permissions::currentPermissionPreset(arg0, arg1));
  });

  registry.add("permissionPresetCompletions", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("permissionPresetCompletions", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "permissionPresetCompletions", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "permissionPresetCompletions", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "permissionPresetCompletions", 2);
    return cppan::encode_result(permissions::permissionPresetCompletions(arg0, arg1, arg2));
  });

}
