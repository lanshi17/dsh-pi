// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import transport_recovery;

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
  registry.add("recoveryDelayMs", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("recoveryDelayMs", args.size(), 3, 3);
    const auto arg0 = cppan::decode<double>(args.at(0), "recoveryDelayMs", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "recoveryDelayMs", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "recoveryDelayMs", 2);
    return cppan::encode_result(transport_recovery::recoveryDelayMs(arg0, arg1, arg2));
  });

  registry.add("queueWaitDelayMs", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 5) bad_arity("queueWaitDelayMs", args.size(), 5, 5);
    const auto arg0 = cppan::decode<double>(args.at(0), "queueWaitDelayMs", 0);
    const auto arg1 = cppan::decode<double>(args.at(1), "queueWaitDelayMs", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "queueWaitDelayMs", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "queueWaitDelayMs", 3);
    const auto arg4 = cppan::decode<cppan::Json>(args.at(4), "queueWaitDelayMs", 4);
    return cppan::encode_result(transport_recovery::queueWaitDelayMs(arg0, arg1, arg2, arg3, arg4));
  });

  registry.add("registerTransportRecovery", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 4) bad_arity("registerTransportRecovery", args.size(), 4, 4);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "registerTransportRecovery", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "registerTransportRecovery", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "registerTransportRecovery", 2);
    const auto arg3 = cppan::decode<cppan::Json>(args.at(3), "registerTransportRecovery", 3);
    return cppan::encode_result(transport_recovery::registerTransportRecovery(arg0, arg1, arg2, arg3));
  });

}
