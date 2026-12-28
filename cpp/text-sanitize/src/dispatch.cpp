// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import text_sanitize;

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
  registry.add("displayText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("displayText", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "displayText", 0);
    return cppan::encode_result(text_sanitize::displayText(arg0));
  });

  registry.add("displayInlineText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("displayInlineText", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "displayInlineText", 0);
    return cppan::encode_result(text_sanitize::displayInlineText(arg0));
  });

  registry.add("sanitizePastedText", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("sanitizePastedText", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "sanitizePastedText", 0);
    return cppan::encode_result(text_sanitize::sanitizePastedText(arg0));
  });

  registry.add("stripAnsi", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("stripAnsi", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "stripAnsi", 0);
    return cppan::encode_result(text_sanitize::stripAnsi(arg0));
  });

}
