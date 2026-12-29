// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import links;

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
  registry.add("extractLinks", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("extractLinks", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "extractLinks", 0);
    return cppan::encode_result(links::extractLinks(arg0));
  });

  registry.add("isOpenableUrl", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isOpenableUrl", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "isOpenableUrl", 0);
    return cppan::encode_result(links::isOpenableUrl(arg0));
  });

  registry.add("lastSessionLink", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("lastSessionLink", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "lastSessionLink", 0);
    return cppan::encode_result(links::lastSessionLink(arg0));
  });

  registry.add("openerCommandFor", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("openerCommandFor", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "openerCommandFor", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "openerCommandFor", 1);
    return cppan::encode_result(links::openerCommandFor(arg0, arg1));
  });

  registry.add("createUrlOpener", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (!args.empty()) bad_arity("createUrlOpener", args.size(), 0, 0);
    return cppan::encode_result(links::createUrlOpener());
  });

}
