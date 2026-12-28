// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import exit_confirm;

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
  registry.add("isInterruptBurst", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isInterruptBurst", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "isInterruptBurst", 0);
    return cppan::encode_result(exit_confirm::isInterruptBurst(arg0));
  });

  registry.add("isTerminalReport", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("isTerminalReport", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "isTerminalReport", 0);
    return cppan::encode_result(exit_confirm::isTerminalReport(arg0));
  });

  registry.add("interruptEvent", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("interruptEvent", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "interruptEvent", 0);
    return cppan::encode_result(exit_confirm::interruptEvent(arg0));
  });

}
