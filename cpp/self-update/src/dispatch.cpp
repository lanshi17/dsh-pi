// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import self_update;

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
  registry.add("isValidVersion", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isValidVersion", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "isValidVersion", 0);
    return cppan::encode_result(self_update::isValidVersion(arg0));
  });

  registry.add("compareVersions", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("compareVersions", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "compareVersions", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "compareVersions", 1);
    return cppan::encode_result(self_update::compareVersions(arg0, arg1));
  });

  registry.add("defaultUpdateTag", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("defaultUpdateTag", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "defaultUpdateTag", 0);
    return cppan::encode_result(self_update::defaultUpdateTag(arg0));
  });

  registry.add("isValidUpdateTag", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isValidUpdateTag", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "isValidUpdateTag", 0);
    return cppan::encode_result(self_update::isValidUpdateTag(arg0));
  });

  registry.add("isSourceCheckout", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isSourceCheckout", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "isSourceCheckout", 0);
    return cppan::encode_result(self_update::isSourceCheckout(arg0));
  });

  registry.add("installedVersion", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("installedVersion", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "installedVersion", 0);
    return cppan::encode_result(self_update::installedVersion(arg0));
  });

  registry.add("selfUpdateInstallArgs", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("selfUpdateInstallArgs", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "selfUpdateInstallArgs", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "selfUpdateInstallArgs", 1);
    return cppan::encode_result(self_update::selfUpdateInstallArgs(arg0, arg1));
  });

}
