// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import model_command;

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
  registry.add("modelArgumentCompletions", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("modelArgumentCompletions", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "modelArgumentCompletions", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "modelArgumentCompletions", 1);
    return cppan::encode_result(model_command::modelArgumentCompletions(arg0, arg1));
  });

  registry.add("matchEffort", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("matchEffort", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "matchEffort", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "matchEffort", 1);
    return cppan::encode_result(model_command::matchEffort(arg0, arg1));
  });

}
