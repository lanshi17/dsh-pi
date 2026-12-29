// Generated dispatch: one lambda per ported function. Never edit by hand.
//
// `cpp-anything refresh` regenerates it when a signature changes.
#include <cstdint>
#include <string>
#include <string_view>
#include <vector>

#include "cppan/wire.hpp"
import skill_search;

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
  registry.add("parseSkillRequest", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("parseSkillRequest", args.size(), 1, 1);
    const auto arg0 = cppan::decode<std::string_view>(args.at(0), "parseSkillRequest", 0);
    return cppan::encode_result(skill_search::parseSkillRequest(arg0));
  });

  registry.add("skillSearchTerms", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 1) bad_arity("skillSearchTerms", args.size(), 1, 1);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "skillSearchTerms", 0);
    return cppan::encode_result(skill_search::skillSearchTerms(arg0));
  });

  registry.add("searchSkills", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("searchSkills", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "searchSkills", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "searchSkills", 1);
    return cppan::encode_result(skill_search::searchSkills(arg0, arg1));
  });

  registry.add("formatSkillRows", [](const std::vector<cppan::Json>& args) -> cppan::Json {
    if (args.size() != 2) bad_arity("formatSkillRows", args.size(), 2, 2);
    const auto arg0 = cppan::decode<cppan::Json>(args.at(0), "formatSkillRows", 0);
    const auto arg1 = cppan::decode<cppan::Json>(args.at(1), "formatSkillRows", 1);
    return cppan::encode_result(skill_search::formatSkillRows(arg0, arg1));
  });

}
