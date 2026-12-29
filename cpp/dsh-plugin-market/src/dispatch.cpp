// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import dsh_plugin_market;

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
  registry.add("parseDshPluginCatalog", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseDshPluginCatalog", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "parseDshPluginCatalog", 0);
    return cppan::encode_result(dsh_plugin_market::parseDshPluginCatalog(arg0));
  });

  registry.add("searchDshPluginEntries", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("searchDshPluginEntries", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "searchDshPluginEntries", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "searchDshPluginEntries", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "searchDshPluginEntries", 2);
    return cppan::encode_result(dsh_plugin_market::searchDshPluginEntries(arg0, arg1, arg2));
  });

  registry.add("dshPluginCatalogUrl", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("dshPluginCatalogUrl", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "dshPluginCatalogUrl", 0);
    return cppan::encode_result(dsh_plugin_market::dshPluginCatalogUrl(arg0));
  });

  registry.add("clearDshPluginCatalogCache", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (!args.empty()) bad_arity("clearDshPluginCatalogCache", args.size(), 0, 0);
    return cppan::encode_result(dsh_plugin_market::clearDshPluginCatalogCache());
  });

  registry.add("dshPluginSearchView", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("dshPluginSearchView", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "dshPluginSearchView", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "dshPluginSearchView", 1);
    const auto arg2 = cppan::decode<bool>(args.at(2), "dshPluginSearchView", 2);
    return cppan::encode_result(dsh_plugin_market::dshPluginSearchView(arg0, arg1, arg2));
  });

}
