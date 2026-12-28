// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import host_views;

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
  registry.add("mcpRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("mcpRows", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "mcpRows", 0);
    return cppan::encode_result(host_views::mcpRows(arg0));
  });

  registry.add("pluginRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("pluginRows", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "pluginRows", 0);
    return cppan::encode_result(host_views::pluginRows(arg0));
  });

  registry.add("presetRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("presetRows", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "presetRows", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "presetRows", 1);
    return cppan::encode_result(host_views::presetRows(arg0, arg1));
  });

  registry.add("workspaceRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("workspaceRows", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "workspaceRows", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "workspaceRows", 1);
    return cppan::encode_result(host_views::workspaceRows(arg0, arg1));
  });

  registry.add("directoryLines", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("directoryLines", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "directoryLines", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "directoryLines", 1);
    return cppan::encode_result(host_views::directoryLines(arg0, arg1));
  });

  registry.add("terminalSetupLines", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (!args.empty()) bad_arity("terminalSetupLines", args.size(), 0, 0);
    return cppan::encode_result(host_views::terminalSetupLines());
  });

}
