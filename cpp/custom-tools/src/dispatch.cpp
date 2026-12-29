// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import custom_tools;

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
  registry.add("listToolFiles", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("listToolFiles", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "listToolFiles", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "listToolFiles", 1);
    return cppan::encode_result(custom_tools::listToolFiles(arg0, arg1));
  });

  registry.add("parseToolModule", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseToolModule", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "parseToolModule", 0);
    return cppan::encode_result(custom_tools::parseToolModule(arg0));
  });

  registry.add("readToolsTrust", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("readToolsTrust", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "readToolsTrust", 0);
    return cppan::encode_result(custom_tools::readToolsTrust(arg0));
  });

  registry.add("trustCustomTools", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("trustCustomTools", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "trustCustomTools", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "trustCustomTools", 1);
    return cppan::encode_result(custom_tools::trustCustomTools(arg0, arg1));
  });

  registry.add("untrustCustomTools", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("untrustCustomTools", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "untrustCustomTools", 0);
    return cppan::encode_result(custom_tools::untrustCustomTools(arg0));
  });

  registry.add("customToolsEnabled", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (!args.empty()) bad_arity("customToolsEnabled", args.size(), 0, 0);
    return cppan::encode_result(custom_tools::customToolsEnabled());
  });

  registry.add("customToolsStatus", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("customToolsStatus", args.size(), 3, 3);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "customToolsStatus", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "customToolsStatus", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "customToolsStatus", 2);
    return cppan::encode_result(custom_tools::customToolsStatus(arg0, arg1, arg2));
  });

  registry.add("customToolsStatusText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("customToolsStatusText", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "customToolsStatusText", 0);
    return cppan::encode_result(custom_tools::customToolsStatusText(arg0));
  });

}
