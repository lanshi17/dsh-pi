// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import tool_label;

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
  registry.add("toolCallTone", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("toolCallTone", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "toolCallTone", 0);
    return cppan::encode_result(tool_label::toolCallTone(arg0));
  });

  registry.add("toolCallLabel", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("toolCallLabel", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "toolCallLabel", 0);
    return cppan::encode_result(tool_label::toolCallLabel(arg0));
  });

}
