// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import marketplace;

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
  registry.add("dshHome", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("dshHome", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "dshHome", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "dshHome", 1);
    return cppan::encode_result(marketplace::dshHome(arg0, arg1));
  });

  registry.add("profileDir", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("profileDir", args.size(), 3, 3);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "profileDir", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "profileDir", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "profileDir", 2);
    return cppan::encode_result(marketplace::profileDir(arg0, arg1, arg2));
  });

  registry.add("profilePackagePath", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("profilePackagePath", args.size(), 3, 3);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "profilePackagePath", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "profilePackagePath", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "profilePackagePath", 2);
    return cppan::encode_result(marketplace::profilePackagePath(arg0, arg1, arg2));
  });

  registry.add("readProfilePackages", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("readProfilePackages", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "readProfilePackages", 0);
    return cppan::encode_result(marketplace::readProfilePackages(arg0));
  });

  registry.add("isValidPackageSpec", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isValidPackageSpec", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "isValidPackageSpec", 0);
    return cppan::encode_result(marketplace::isValidPackageSpec(arg0));
  });

  registry.add("parseMarketplaceRequest", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseMarketplaceRequest", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseMarketplaceRequest", 0);
    return cppan::encode_result(marketplace::parseMarketplaceRequest(arg0));
  });

  registry.add("profileCommand", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("profileCommand", args.size(), 3, 3);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "profileCommand", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "profileCommand", 1);
    const auto arg2 = cppan::decode<std::string_view>(args.at(2), "profileCommand", 2);
    return cppan::encode_result(marketplace::profileCommand(arg0, arg1, arg2));
  });

  registry.add("marketplaceRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("marketplaceRows", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "marketplaceRows", 0);
    return cppan::encode_result(marketplace::marketplaceRows(arg0));
  });

  registry.add("profileCommandReport", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("profileCommandReport", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "profileCommandReport", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "profileCommandReport", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "profileCommandReport", 2);
    return cppan::encode_result(marketplace::profileCommandReport(arg0, arg1, arg2));
  });

}
