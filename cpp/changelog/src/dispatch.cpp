// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import changelog;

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
  registry.add("findChangelog", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("findChangelog", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "findChangelog", 0);
    return cppan::encode_result(changelog::findChangelog(arg0));
  });

  registry.add("parseChangelog", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseChangelog", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseChangelog", 0);
    return cppan::encode_result(changelog::parseChangelog(arg0));
  });

  registry.add("selectChangelog", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("selectChangelog", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "selectChangelog", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "selectChangelog", 1);
    return cppan::encode_result(changelog::selectChangelog(arg0, arg1));
  });

  registry.add("changelogRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("changelogRows", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "changelogRows", 0);
    return cppan::encode_result(changelog::changelogRows(arg0));
  });

}
