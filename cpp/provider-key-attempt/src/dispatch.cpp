// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import provider_key_attempt;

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
  registry.add("currentProviderKeyAttempt", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (!args.empty()) bad_arity("currentProviderKeyAttempt", args.size(), 0, 0);
    return cppan::encode_result(provider_key_attempt::currentProviderKeyAttempt());
  });

  registry.add("runWithProviderKeyAttempt", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("runWithProviderKeyAttempt", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "runWithProviderKeyAttempt", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "runWithProviderKeyAttempt", 1);
    return cppan::encode_result(provider_key_attempt::runWithProviderKeyAttempt(arg0, arg1));
  });

  registry.add("attemptKeyFor", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("attemptKeyFor", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "attemptKeyFor", 0);
    return cppan::encode_result(provider_key_attempt::attemptKeyFor(arg0));
  });

}
