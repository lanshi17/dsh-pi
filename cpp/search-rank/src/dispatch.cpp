// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import search_rank;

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
  registry.add("rankSearch", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 3) bad_arity("rankSearch", args.size(), 3, 3);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "rankSearch", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "rankSearch", 1);
    const auto arg2 = cppan::decode<cppan::Json>(args.at(2), "rankSearch", 2);
    return cppan::encode_result(search_rank::rankSearch(arg0, arg1, arg2));
  });

  registry.add("modelSearchFields", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("modelSearchFields", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "modelSearchFields", 0);
    return cppan::encode_result(search_rank::modelSearchFields(arg0));
  });

  registry.add("rankModelChoices", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("rankModelChoices", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "rankModelChoices", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "rankModelChoices", 1);
    return cppan::encode_result(search_rank::rankModelChoices(arg0, arg1));
  });

  registry.add("rankModelIds", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("rankModelIds", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "rankModelIds", 0);
    const auto arg1 = cppan::decode<std::string_view>(args.at(1), "rankModelIds", 1);
    return cppan::encode_result(search_rank::rankModelIds(arg0, arg1));
  });

}
