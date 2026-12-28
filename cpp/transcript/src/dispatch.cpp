// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import transcript;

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
  registry.add("collapseBlankLines", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("collapseBlankLines", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "collapseBlankLines", 0);
    return cppan::encode_result(transcript::collapseBlankLines(arg0));
  });

  registry.add("validateToolCardQuery", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("validateToolCardQuery", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "validateToolCardQuery", 0);
    return cppan::encode_result(transcript::validateToolCardQuery(arg0));
  });

  registry.add("matchesToolCardFilter", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("matchesToolCardFilter", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "matchesToolCardFilter", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "matchesToolCardFilter", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "matchesToolCardFilter", 2);
    return cppan::encode_result(transcript::matchesToolCardFilter(arg0, arg1, arg2));
  });

}
