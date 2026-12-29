// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import sqlite_credentials;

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
  registry.add("verifyCredentialKey", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("verifyCredentialKey", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "verifyCredentialKey", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "verifyCredentialKey", 1);
    return cppan::encode_result(sqlite_credentials::verifyCredentialKey(arg0, arg1));
  });

  registry.add("listStoredCredentials", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (!args.empty()) bad_arity("listStoredCredentials", args.size(), 0, 0);
    return cppan::encode_result(sqlite_credentials::listStoredCredentials());
  });

  registry.add("setStoredKey", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("setStoredKey", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "setStoredKey", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "setStoredKey", 1);
    return cppan::encode_result(sqlite_credentials::setStoredKey(arg0, arg1));
  });

  registry.add("removeStoredCredential", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("removeStoredCredential", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "removeStoredCredential", 0);
    return cppan::encode_result(sqlite_credentials::removeStoredCredential(arg0));
  });

}
