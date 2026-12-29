// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import security;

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
  registry.add("securityConfigPath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("securityConfigPath", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "securityConfigPath", 0);
    return cppan::encode_result(security::securityConfigPath(arg0));
  });

  registry.add("parseSecurityConfig", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseSecurityConfig", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseSecurityConfig", 0);
    return cppan::encode_result(security::parseSecurityConfig(arg0));
  });

  registry.add("readSecurityConfig", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("readSecurityConfig", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "readSecurityConfig", 0);
    return cppan::encode_result(security::readSecurityConfig(arg0));
  });

  registry.add("parseSemgrep", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseSemgrep", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseSemgrep", 0);
    return cppan::encode_result(security::parseSemgrep(arg0));
  });

  registry.add("parseTrivy", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseTrivy", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseTrivy", 0);
    return cppan::encode_result(security::parseTrivy(arg0));
  });

  registry.add("parseScannerOutput", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("parseScannerOutput", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseScannerOutput", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "parseScannerOutput", 1);
    return cppan::encode_result(security::parseScannerOutput(arg0, arg1));
  });

  registry.add("securityDir", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("securityDir", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "securityDir", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "securityDir", 1);
    return cppan::encode_result(security::securityDir(arg0, arg1));
  });

  registry.add("listScans", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("listScans", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "listScans", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "listScans", 1);
    return cppan::encode_result(security::listScans(arg0, arg1));
  });

  registry.add("readScan", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("readScan", args.size(), 3, 3);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "readScan", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "readScan", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "readScan", 2);
    return cppan::encode_result(security::readScan(arg0, arg1, arg2));
  });

  registry.add("severityCounts", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("severityCounts", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "severityCounts", 0);
    return cppan::encode_result(security::severityCounts(arg0));
  });

  registry.add("scanRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("scanRows", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "scanRows", 0);
    return cppan::encode_result(security::scanRows(arg0));
  });

  registry.add("planLines", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("planLines", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "planLines", 0);
    return cppan::encode_result(security::planLines(arg0));
  });

  registry.add("setSecurityEnabled", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("setSecurityEnabled", args.size(), 1, 1);
    const auto arg0 = cppan::decode<bool>(args.at(0), "setSecurityEnabled", 0);
    return cppan::encode_result(security::setSecurityEnabled(arg0));
  });

  registry.add("isSecurityEnabled", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (!args.empty()) bad_arity("isSecurityEnabled", args.size(), 0, 0);
    return cppan::encode_result(security::isSecurityEnabled());
  });

}
