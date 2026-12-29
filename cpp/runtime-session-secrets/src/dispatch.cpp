// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import session_secrets;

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
  registry.add("isSessionSecretName", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isSessionSecretName", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "isSessionSecretName", 0);
    return cppan::encode_result(session_secrets::isSessionSecretName(arg0));
  });

  registry.add("listSessionSecrets", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("listSessionSecrets", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "listSessionSecrets", 0);
    return cppan::encode_result(session_secrets::listSessionSecrets(arg0));
  });

  registry.add("removeSessionSecret", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("removeSessionSecret", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "removeSessionSecret", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "removeSessionSecret", 1);
    return cppan::encode_result(session_secrets::removeSessionSecret(arg0, arg1));
  });

  registry.add("clearSessionSecrets", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("clearSessionSecrets", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "clearSessionSecrets", 0);
    return cppan::encode_result(session_secrets::clearSessionSecrets(arg0));
  });

  registry.add("resolveSessionSecret", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("resolveSessionSecret", args.size(), 2, 2);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "resolveSessionSecret", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "resolveSessionSecret", 1);
    return cppan::encode_result(session_secrets::resolveSessionSecret(arg0, arg1));
  });

  registry.add("sessionSecretEnvironment", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("sessionSecretEnvironment", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "sessionSecretEnvironment", 0);
    return cppan::encode_result(session_secrets::sessionSecretEnvironment(arg0));
  });

  registry.add("sessionSecretVariableNames", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("sessionSecretVariableNames", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "sessionSecretVariableNames", 0);
    return cppan::encode_result(session_secrets::sessionSecretVariableNames(arg0));
  });

  registry.add("formatSessionSecretVariables", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("formatSessionSecretVariables", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatSessionSecretVariables", 0);
    return cppan::encode_result(session_secrets::formatSessionSecretVariables(arg0));
  });

}
